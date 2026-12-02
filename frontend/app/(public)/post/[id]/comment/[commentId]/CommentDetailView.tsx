"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import CommentCard, {
  type CommentResponse,
} from "@/components/comment/CommentCard";
import CommentComposer from "@/components/comment/CommentComposer";
import type { CurrentUser } from "@/lib/user";

const API_BASE = process.env.NEXT_PUBLIC_API_URL

interface Props {
  postId: string;
  commentId: string;
  currentUser: CurrentUser | null;
}

export default function CommentDetailView({
  postId,
  commentId,
  currentUser,
}: Props) {
      const [comments, setComments] = useState<CommentResponse[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(`${API_BASE}/api/posts/${postId}/comments`, {
      credentials: "include",
    }) .then((res) => res.json())
      .then((data) => setComments(data.data.comments ?? []))
      .finally(() => setLoading(false));
  }, [postId]);

  if (loading) return <p>Loading...</p>;

  const comment = comments.find((c) => c.id === commentId);

  if (!comment) return <p>Comment not found.</p>;

    return (
    <main>
      <Link href={`/post/${postId}`}>Back to post</Link>

      <CommentCard
        comment={comment}
        replyCount={comments.filter((c) => c.parent_id === commentId).length}
        isOwner={comment.user_id === currentUser?.id}
      />

       {currentUser && (
        <CommentComposer
          postId={postId}
          parentId={commentId}
          onPosted={(reply) => setComments([...comments, reply])}
        />
      )}

        {comments
        .filter((c) => c.parent_id === commentId)
        .map((reply) => (
          <CommentCard
            key={reply.id}
            comment={reply}
            replyCount={comments.filter((c) => c.parent_id === reply.id).length}
            isOwner={reply.user_id === currentUser?.id}
          />
        ))}
    </main>
  );
}
