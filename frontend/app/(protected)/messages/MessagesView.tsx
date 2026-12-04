"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import UserAvatar from "@/components/ui/UserAvatar";
import type { CurrentUser } from "@/lib/user";

const API_BASE = (process.env.NEXT_PUBLIC_API_URL ?? "").replace(/\/+$/, "");
const WS_BASE = process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:8080";
const MESSAGE_LIMIT = 2000;

interface Chat {
  id: string;
}

interface Message {
  id: string;
  chat_id: string;
  sender_id: string;
  content: string;
  post_id?: string | null;
  seq: number;
  created_at: string;
}

interface SharedPost {
  content: string;
  author_username: string;
  media?: { ordinal: number; url: string }[];
}

function mergeMessages(current: Message[], incoming: Message[]) {
  const messages = new Map(current.map((message) => [message.id, message]));

  incoming.forEach((message) => messages.set(message.id, message));

  return [...messages.values()].sort((a, b) => a.seq - b.seq);
}

function formatTime(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";

  return date.toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
}

function SharedPostPreview({ postID }: { postID: string }) {
  const [post, setPost] = useState<SharedPost | null>(null);

  useEffect(() => {
    let cancelled = false;
    setPost(null);

    fetch(`${API_BASE}/api/posts/${encodeURIComponent(postID)}`, {
      credentials: "include",
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled) setPost(data?.data?.post ?? null);
      })
      .catch(() => {
        if (!cancelled) setPost(null);
      });

    return () => {
      cancelled = true;
    };
  }, [postID]);

  return (
    <Link href={`/post/${encodeURIComponent(postID)}`}>
      {post ? (
        <div className="mt-2 rounded-xl border border-white/20 p-3">
          <p className="text-xs">@{post.author_username}</p>
          <p className="whitespace-pre-wrap">{post.content}</p>

          {post.media?.map((item) => (
            <img
              key={item.ordinal}
              src={item.url}
              alt="Shared post"
              loading="lazy"
            />
          ))}
        </div>
      ) : (
        <p>View shared post</p>
      )}
    </Link>
  );
}

interface MessagesViewProps {
  user: CurrentUser;
}

export default function MessagesView({ user }: MessagesViewProps) {
  const [chat, setChat] = useState<Chat | null>(null);
  const [partnerUsername, setPartnerUsername] = useState("");
  const [usernameInput, setUsernameInput] = useState("");

  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");

  const [isOpeningChat, setIsOpeningChat] = useState(false);
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);
  const [isConnected, setIsConnected] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);

  const [openChatError, setOpenChatError] = useState<string | null>(null);
  const [messagesError, setMessagesError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);

  const [connectionAttempt, setConnectionAttempt] = useState(0);

  const socketRef = useRef<WebSocket | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  // Open a chat
  async function handleOpenChat(event: React.FormEvent) {
    event.preventDefault();

    const username = usernameInput.trim().replace(/^@/, "").toLowerCase();

    if (!username || isOpeningChat) return;

    setIsOpeningChat(true);
    setOpenChatError(null);

    try {
      const res = await fetch(`${API_BASE}/api/chats`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username }),
      });

      const data = await res.json();

      if (!res.ok) {
        setOpenChatError(data.message ?? "Could not open chat.");
        return;
      }

      const openedChat = data.data?.chat;

      if (!openedChat?.id) {
        setOpenChatError("Invalid chat response.");
        return;
      }

      setChat(openedChat);
      setPartnerUsername(username);
      setMessages([]);
      setDraft("");
      setMessagesError(null);
      setSendError(null);
      setIsLoadingMessages(true);
      setUsernameInput("");
      setConnectionAttempt((attempt) => attempt + 1);
    } catch {
      setOpenChatError("Could not reach the server.");
    } finally {
      setIsOpeningChat(false);
    }
  }

  // Load history and connect WebSocket
  useEffect(() => {
    if (!chat) return;

    const chatID = chat.id;
    let cancelled = false;
    let socket: WebSocket | null = null;

    setIsLoadingMessages(true);
    setIsConnected(false);
    setIsConnecting(true);
    setMessagesError(null);

    fetch(`${API_BASE}/api/chats/${encodeURIComponent(chatID)}/messages`, {
      credentials: "include",
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled) return;

        if (!data || !Array.isArray(data.data?.messages)) {
          setMessagesError("Could not load messages.");
          return;
        }

        setMessages((current) =>
          mergeMessages(current, data.data.messages),
        );
      })
      .catch(() => {
        if (!cancelled) setMessagesError("Could not load messages.");
      })
      .finally(() => {
        if (!cancelled) setIsLoadingMessages(false);
      });

    async function connect() {
      try {
        const res = await fetch(`${API_BASE}/api/auth/ws-ticket`, {
          credentials: "include",
          cache: "no-store",
        });

        const data = await res.json();
        const ticket = data.data?.ticket;

        if (!res.ok || !ticket) {
          throw new Error(data.message ?? "Could not authorize chat.");
        }

        if (cancelled) return;

        const url = new URL(
          `/api/chats/${encodeURIComponent(chatID)}/ws`,
          WS_BASE,
        );

        socket = new WebSocket(url, [`xclone-auth.${ticket}`]);
        socketRef.current = socket;

        const isCurrent = () =>
          !cancelled && socketRef.current === socket;

        socket.onopen = () => {
          if (!isCurrent()) return;

          setIsConnected(true);
          setIsConnecting(false);
          setSendError(null);
        };

        socket.onmessage = (event) => {
          if (!isCurrent()) return;

          const message = JSON.parse(event.data) as Message;

          if (!message.id || message.chat_id !== chatID) return;

          setMessages((current) =>
            mergeMessages(current, [message]),
          );
        };

        socket.onerror = () => {
          if (!isCurrent()) return;

          setIsConnected(false);
          setIsConnecting(false);
          setSendError("Chat connection failed.");
        };

        socket.onclose = () => {
          if (!isCurrent()) return;

          setIsConnected(false);
          setIsConnecting(false);
          setSendError("Connection closed. Reopen the chat to reconnect.");
        };
      } catch (error) {
        if (cancelled) return;

        setIsConnected(false);
        setIsConnecting(false);
        setSendError(
          error instanceof Error ? error.message : "Could not connect.",
        );
      }
    }

    connect();

    return () => {
      cancelled = true;

      if (socketRef.current === socket) {
        socketRef.current = null;
      }

      socket?.close();
    };
  }, [chat?.id, connectionAttempt]);

  // Scroll to latest message
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length]);

  // Send message
  function sendMessage() {
    const content = draft.trim();
    const socket = socketRef.current;

    if (!chat || !content) return;

    if (!socket || socket.readyState !== WebSocket.OPEN) {
      setSendError("Chat is not connected.");
      return;
    }

    socket.send(JSON.stringify({ content }));
    setDraft("");
    setSendError(null);
  }

  return (
    <div className="min-h-screen bg-black text-[#e7e9ea] flex justify-center">
      <div className="w-full max-w-[600px] border-x border-[#2f3336] flex flex-col h-screen">

        <header className="sticky top-0 bg-black/80 border-b border-[#2f3336] z-10">
          <div className="flex items-center gap-4 px-4 py-3">
            <Link
              href="/dashboard"
              aria-label="Back to home"
              className="w-9 h-9 rounded-full flex items-center justify-center"
            >
              ←
            </Link>

            <div>
              <h1 className="text-xl font-bold">Messages</h1>

              {partnerUsername && (
                <>
                  <p className="text-sm text-[#71767b]">
                    @{partnerUsername}
                  </p>

                  <p className="text-sm text-[#71767b]">
                    {isConnected
                      ? "Connected"
                      : isConnecting
                        ? "Connecting…"
                        : "Disconnected"}
                  </p>

                  {!isConnected && !isConnecting && (
                    <button
                      type="button"
                      onClick={() => {
                        setSendError(null);
                        setConnectionAttempt((attempt) => attempt + 1);
                      }}
                      className="text-sm text-[#1d9bf0]"
                    >
                      Reconnect
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </header>

        {/* Open chat */}
        <form onSubmit={handleOpenChat} className="border-b border-[#2f3336] p-4">
          <label htmlFor="chat-username" className="block text-sm mb-2">
            Message someone by username
          </label>

          <div className="flex gap-2">
            <input
              id="chat-username"
              value={usernameInput}
              onChange={(e) => setUsernameInput(e.target.value)}
              placeholder="@username"
              className="flex-1 bg-transparent border border-[#2f3336] rounded-full px-4 py-2"
            />

            <button
              type="submit"
              disabled={isOpeningChat || !usernameInput.trim()}
              className="px-4 py-2 rounded-full bg-[#1d9bf0] text-white disabled:opacity-50"
            >
              {isOpeningChat ? "Opening…" : "Open chat"}
            </button>
          </div>

          {openChatError && (
            <p className="mt-2 text-sm text-[#f4212e]">
              {openChatError}
            </p>
          )}
        </form>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {!chat && (
            <p className="text-center py-10 text-[#71767b]">
              Enter a username above to start a conversation.
            </p>
          )}

          {isLoadingMessages && (
            <p className="text-center py-10">Loading messages…</p>
          )}

          {messagesError && (
            <p className="text-center text-[#f4212e]">{messagesError}</p>
          )}

          {chat && !isLoadingMessages && !messagesError && messages.length === 0 && (
            <p className="text-center py-10 text-[#71767b]">
              No messages yet. Say hello to @{partnerUsername}.
            </p>
          )}

          {messages.map((message) => {
            const isOwn = message.sender_id === user.id;

            return (
              <div
                key={message.id}
                className={`flex items-end gap-2 ${
                  isOwn ? "justify-end" : "justify-start"
                }`}
              >
                {!isOwn && (
                  <UserAvatar name={partnerUsername} size="sm" />
                )}

                <div
                  className={`max-w-[75%] px-4 py-2 rounded-2xl ${
                    isOwn
                      ? "bg-[#1d9bf0] text-white rounded-br-sm"
                      : "bg-[#202327] rounded-bl-sm"
                  }`}
                >
                  <p className="whitespace-pre-wrap break-words">
                    {message.content}
                  </p>

                  {message.post_id && (
                    <SharedPostPreview postID={message.post_id} />
                  )}

                  <p className="text-[11px] mt-1">
                    {formatTime(message.created_at)}
                  </p>
                </div>
              </div>
            );
          })}

          <div ref={bottomRef} />
        </div>

        {/* Send message */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage();
          }}
          className="border-t border-[#2f3336] p-4"
        >
          {sendError && (
            <p className="mb-2 text-sm text-[#f4212e]">{sendError}</p>
          )}

          <div className="flex items-end gap-2">
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  sendMessage();
                }
              }}
              disabled={!chat}
              rows={1}
              maxLength={MESSAGE_LIMIT}
              placeholder={chat ? "Start a new message" : "Open a chat first"}
              className="flex-1 bg-transparent resize-none text-lg focus:outline-none disabled:cursor-not-allowed"
            />

            <div className="flex items-center gap-3">
              {draft.length > 0 && (
                <span className="text-sm text-[#71767b]">
                  {MESSAGE_LIMIT - draft.length}
                </span>
              )}

              <button
                type="submit"
                disabled={!chat || !draft.trim()}
                className="px-4 py-2 rounded-full bg-[#1d9bf0] text-white disabled:opacity-50"
              >
                Send
              </button>
            </div>
          </div>
        </form>

      </div>
    </div>
  );
}