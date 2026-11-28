package realtime 

import ( 
	"sync"
    "backend/models"
)

type Hub struct {
	//lock that protects shared data.
	mu sync.Mutex
	//stores websocket clients grouped by chat id
	byChat map[string]map[*Client]struct{}
}

func NewHub() *Hub {
	return &Hub{
		byChat: make(map[string]map[*Client]struct{}),
	}
}

func (h *Hub) Register(client *Client) {
	h.mu.Lock()
	defer h.mu.Unlock()
//Check whether a client map exists for this chat ID.
    // If not, create one.
	if h.byChat[client.ChatID] == nil {
		h.byChat[client.ChatID] = make(map[*Client]struct{})
	}
//Add the client to this chat's client map.
	h.byChat[client.ChatID][client] = struct{}{}
}

func (h *Hub) Unregister(client *Client) {
	h.mu.Lock()
	//remove client for this chat
	delete(h.byChat[client.ChatID], client)
	
	close (client.Outbound)
    h.mu.Unlock()
	client.conn.Close()
}

func (h *Hub) Broadcast(chatID string, message models.Message) {

	h.mu.Lock()
	for client := range h.byChat[chatID] {
		select {
		case client.Outbound <- message:
		default:
			
		}
	}
	h.mu.Unlock()
}

func (h *Hub) Publish(message models.Message) {
	h.Broadcast(message.ChatID, message)
}