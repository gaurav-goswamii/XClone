package realtime

import (
	"backend/models"
	"github.com/gorilla/websocket"
)

const (
	outboundQueueSize = 32
)

type InboundHandler func(client *Client, payload []byte)

type Client struct {
	ChatID string
	//a channel for client to send message
	Outbound chan models.Message

	hub *Hub
	conn *websocket.Conn
	onMessage InboundHandler
}

func NewClient(
	hub *Hub,
	chatID string,
	conn *websocket.Conn,
	onMessage InboundHandler,
)  *Client {
	return &Client{
		ChatID: chatID,
		Outbound: make(chan models.Message, outboundQueueSize),
		hub: hub,
		conn: conn,
		onMessage: onMessage,
	}
}

func (c *Client) Run() {
	c.hub.Register(c)
		defer c.hub.Unregister(c)
	
		go c.writePump()
	c.readPump()
}

func (c *Client) readPump() {
	for{

		_, payload, err := c.conn.ReadMessage()

			if err != nil {
			return
			}

		if c.onMessage != nil {
			c.onMessage(c, payload)
		}
	}
}

func (c *Client) writePump() {
    
	for message := range c.Outbound {
			if err := c.conn.WriteJSON(message); err != nil {
				c.conn.Close()
				return
			}
	}
}
