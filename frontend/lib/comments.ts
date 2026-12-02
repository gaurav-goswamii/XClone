import type { CommentResponse } from "@/components/comment/CommentCard";

const API_BASE = process.env.NEXT_PUBLIC_API_URL ;


interface CommentsResponse {
    status?: string;
    data?: {
        comments?: CommentResponse[];
    }
}

export async function fetchAllComments(
    postId: string,
): Promise<CommentResponse[]>{

    const allComments: CommentResponse[] = [];

    const response = await fetch(`${API_BASE}/api/posts/${postId}/comments`)
    
    if (!response.ok) {
        throw new Error("Failed to load comments.")
    }

    //reads backend comments data
    const data: CommentsResponse = await response.json()
    const page = data.data?.comments

    if (data.status !== "success" || !Array.isArray(page)) {
        throw new Error("Invalid comments response")
    }

    allComments.push(...page)
    return allComments

}