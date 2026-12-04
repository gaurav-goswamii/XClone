package controllers

import (
	"backend/realtime"
	"backend/service"
	"backend/utils"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strings"

	"github.com/gorilla/websocket"

	"sync"
	"time"
)

const maxChatBodyBytes = 16 << 10

type webSocketTicket struct {
    userID    string
    expiresAt time.Time
}

type ChatController struct {
    chatService *service.ChatService
    jwtSecret   string
    hub         *realtime.Hub

    ticketMu  sync.Mutex
    wsTickets map[string]webSocketTicket
}

func NewChatController(chatService *service.ChatService, jwtSecret string, hub *realtime.Hub) *ChatController {
	return &ChatController{
		chatService: chatService,
		jwtSecret:   jwtSecret,
		hub:         hub,
		    wsTickets:   make(map[string]webSocketTicket),

	}
}

func (c *ChatController) requireAuth(w http.ResponseWriter, r *http.Request) (*utils.JWTClaims, bool) {
	cookie, err := r.Cookie(AuthCookieName)
	if err != nil || cookie.Value == "" {
		writeError(w, http.StatusUnauthorized, "missing authentication token")
		return nil, false
	}

	claims, err := utils.ValidateJWT(cookie.Value, c.jwtSecret)
	if err != nil {
		clearAuthCookie(w)
		writeError(w, http.StatusUnauthorized, "invalid or expired authentication token")
		return nil, false
	}

	return claims, true
}


func (c *ChatController) WebSocketTicketHandler(w http.ResponseWriter, r *http.Request) {
    if r.Method != http.MethodGet {
        writeError(w, http.StatusMethodNotAllowed, "method not allowed")
        return
    }

    claims, ok := c.requireAuth(w, r)
    if !ok {
        return
    }

    ticket, err := utils.GenerateRandomToken(32)
    if err != nil {
        writeError(w, http.StatusInternalServerError, "could not create chat ticket")
        return
    }

    c.ticketMu.Lock()
    now := time.Now()

    // Remove expired tickets so this map doesn't grow indefinitely.
    for existingTicket, stored := range c.wsTickets {
        if !now.Before(stored.expiresAt) {
            delete(c.wsTickets, existingTicket)
        }
    }

    c.wsTickets[ticket] = webSocketTicket{
        userID:    claims.UserID,
        expiresAt: now.Add(30 * time.Second),
    }
    c.ticketMu.Unlock()

    w.Header().Set("Cache-Control", "no-store")
    writeJSON(w, http.StatusOK, APIResponse{
        Status: "success",
        Data:   map[string]string{"ticket": ticket},
    })
}

func (c *ChatController) consumeWebSocketTicket(r *http.Request) (string, string) {
    const prefix = "xclone-auth."

    for _, protocol := range websocket.Subprotocols(r) {
        if !strings.HasPrefix(protocol, prefix) {
            continue
        }

        ticket := strings.TrimPrefix(protocol, prefix)

        c.ticketMu.Lock()
        stored, ok := c.wsTickets[ticket]
        delete(c.wsTickets, ticket)
        c.ticketMu.Unlock()

        if !ok || !time.Now().Before(stored.expiresAt) {
            return "", ""
        }
        return stored.userID, protocol
    }

    return "", ""
}


type StartChatRequest struct {
	Username string `json:"username"`
}

func (c *ChatController) ChatsHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}

	claims, ok := c.requireAuth(w, r)
	if !ok {
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, maxChatBodyBytes)

	var req StartChatRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			writeError(w, http.StatusRequestEntityTooLarge, "request body is too large")
			return
		}
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}

	username := strings.ToLower(strings.TrimSpace(strings.TrimPrefix(req.Username, "@")))
	if username == "" {
		writeError(w, http.StatusBadRequest, "username is required")
		return
	}

	chat, err := c.chatService.StartChatWithUsername(claims.UserID, username)
	if err != nil {
		writeChatError(w, err, "failed to open chat")
		return
	}

	writeJSON(w, http.StatusOK, APIResponse{
		Status: "success",
		Data: map[string]interface{}{
			"chat": chat,
		},
	})
}

var chatUpgrader = websocket.Upgrader{
	CheckOrigin: func(r *http.Request) bool {
		origin := r.Header.Get("Origin")

		return origin == "http://localhost:3000" ||
		origin == "https://x-clone-three-smoky.vercel.app"
	}}

func (c *ChatController) ChatWebSocketHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}

	userID, authProtocol := c.consumeWebSocketTicket(r)
if userID == "" || authProtocol == "" {
    writeError(w, http.StatusUnauthorized, "missing or invalid chat ticket")
    return
}

claims := &utils.JWTClaims{UserID: userID}

// Keep the existing chat membership check above this point.

upgrader := websocket.Upgrader{
    CheckOrigin:  chatUpgrader.CheckOrigin,
    Subprotocols: []string{authProtocol},
}
conn, err := upgrader.Upgrade(w, r, nil)
if err != nil {
    return
}


	chatID := strings.TrimSpace(r.PathValue("id"))
	if chatID == "" {
		writeError(w, http.StatusBadRequest, "chat id is required")
		return
	}

	if _, err := c.chatService.GetChat(claims.UserID, chatID); err != nil {
		writeChatError(w, err, "failed to open chat")
		return
	}

	//run when readpump gets message(json -> go struct)
	onMessage := func(_ *realtime.Client, payload []byte) {
		var req SendMessageRequest

		if err := json.Unmarshal(payload, &req); err != nil {
			log.Printf("invalid websocket for the chat %s: %v", chatID, err)
			return
		}

		_, err := c.chatService.SendMessage(claims.UserID, chatID, req.Content)
		if err != nil {
			log.Printf("failed to send websocket for chat %s: %v", chatID, err)
		}
	}
	// creation and start of a client
	client := realtime.NewClient(c.hub, chatID, conn, onMessage)
	client.Run()
}

func writeChatError(w http.ResponseWriter, err error, fallback string) {
	writeError(w, http.StatusBadRequest, fallback)
}
