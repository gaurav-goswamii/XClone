import { getCurrentUser } from "@/lib/auth";
import CommentDetailView from "./CommentDetailView"

interface PageProps {
  params: Promise<{ id: string; commentId: string }>;
}

export default async function CommentPage({ params }: PageProps) {
  const { id, commentId } = await params;
  const currentUser = await getCurrentUser();

  return(
      <CommentDetailView
        postId ={id}
        commentId={commentId}
        currentUser={currentUser} />
  )}