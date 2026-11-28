package controllers

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"backend/service"
	"backend/utils"
	"backend/realtime"
	"os"
	"github.com/gorilla/websocket"
	"log"
)

const maxChatBodyBytes = 16 << 10

type ChatController struct {
	chatService *service.ChatService
	jwtSecret   string
	hub *realtime.Hub
}

func NewChatController(chatService *service.ChatService, jwtSecret string, hub *realtime.Hub) *ChatController {
	return &ChatController{
		chatService: chatService,
		jwtSecret:   jwtSecret,
		hub: hub,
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
		allowedOrigin := os.Getenv("FRONTEND_ORIGIN")
		if allowedOrigin == "" {
			allowedOrigin = "http://localhost:3000"
		}

		return origin == allowedOrigin
	},
}

func (c *ChatController) ChatWebSocketHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}

	claims, ok := c.requireAuth(w, r)
	if !ok {
		return
	}

	chatID := strings.TrimSpace(r.PathValue("id"))
	if chatID == "" {
		writeError(w, http.StatusBadRequest, "chat id is required")
		return
	}

	if _,err := c.chatService.GetChat(claims.UserID, chatID); err != nil {
		writeChatError(w, err, "failed to open chat")
		return
	}

	conn, err := chatUpgrader.Upgrade(w, r, nil)
	if err != nil {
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
	switch {
	case errors.Is(err, service.ErrChatNotFound):
		writeError(w, http.StatusNotFound, "chat not found")
	case errors.Is(err, service.ErrRecipientNotFound):
		writeError(w, http.StatusNotFound, "user not found")
	case errors.Is(err, service.ErrCannotMessageSelf):
		writeError(w, http.StatusBadRequest, "you cannot message yourself")
	case errors.Is(err, service.ErrInvalidUser):
		writeError(w, http.StatusBadRequest, "invalid user")
	case errors.Is(err, service.ErrEmptyMessage):
		writeError(w, http.StatusBadRequest, "message cannot be empty")
	case errors.Is(err, service.ErrMessageTooLong):
		writeError(w, http.StatusBadRequest, "message exceeds 2000 characters")
	case errors.Is(err, service.ErrInvalidEncoding):
		writeError(w, http.StatusBadRequest, "message contains invalid characters")
	case errors.Is(err, service.ErrUnauthorized):
		writeError(w, http.StatusForbidden, "you are not a participant in this chat")
	default:
		writeError(w, http.StatusInternalServerError, fallback)
	}
}
