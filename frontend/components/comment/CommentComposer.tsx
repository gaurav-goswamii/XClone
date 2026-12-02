"use client";

import { useState } from "react";
import type { CommentResponse } from "./CommentCard";

const API_BASE = process.env.NEXT_PUBLIC_API_URL

export default function CommentComposer({
  postId,
  parentId = null,
  onPosted,
}: {
  postId: string;
  parentId?: string | null;
  onPosted: (comment: CommentResponse) => void;
}) {
  const [content, setContent] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();

    if (!content.trim()) return;

    setLoading(true);

    try {
      const res = await fetch(`${API_BASE}/api/posts/${postId}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          content: content.trim(),
          parent_id: parentId,
        }),
      });

      const data = await res.json();

      if (res.ok) {
        setContent("");
        onPosted(data.data.comment);
      }
    } catch (err) {
      console.log(err);
    }

    setLoading(false);
  }

  return (
    <form onSubmit={handleSubmit}>
      <textarea
        value={content}
        onChange={(e) => setContent(e.target.value)}
        placeholder="Write a comment..."
      />

      <button disabled={loading || !content.trim()}>
        {loading ? "Posting..." : "Reply"}
      </button>
    </form>
  );
}