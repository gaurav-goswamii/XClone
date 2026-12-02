import Link from "next/link";
import UserAvatar from "../ui/UserAvatar";

export interface CommentResponse {
  id: string;
  post_id: string;
  user_id: string;
  author_name: string;
  author_username: string;
  author_avatar?: string;
  content: string;
  parent_id: string | null;
  created_at: string;
}

export default function CommentCard({
  comment,
  replyCount,
  isOwner = false,
  onDelete,
}: {
  comment: CommentResponse;
  replyCount: number;
  isOwner?: boolean;
  onDelete?: (id: string) => void;
}) {
  return (
    <article className="flex gap-3 border-b p-4">

      <Link href={`/${comment.author_username}`}>
        <UserAvatar
          src={comment.author_avatar}
          name={comment.author_name}
          size="sm"
        />
      </Link>

      <div>
        <Link href={`/${comment.author_username}`}>
          @{comment.author_username}
        </Link>

        <p>{new Date(comment.created_at).toLocaleDateString()}</p>

        <p>{comment.content}</p>

        <Link href={`/post/${comment.post_id}/comment/${comment.id}`}>
          {replyCount} replies
        </Link>

        {isOwner && onDelete && (
          <button onClick={() => onDelete(comment.id)}>
            Delete
          </button>
        )}
      </div>

    </article>
  );
}