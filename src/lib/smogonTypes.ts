/** Contrato de /api/smogon/* compartido entre el server (server/smogon.ts) y el scout. */
export interface SearchHit {
  title: string;
  postUrl: string;
  threadId: number | null;
  postId: number | null;
  author: string;
  date: string;
  snippet: string;
}

export interface ThreadPost {
  author: string;
  postId: number | null;
  page: number;
  text: string;
  replayLinks: string[];
  mentions?: string[];
  evidenceText?: string;
}

export interface ThreadPage {
  title: string;
  posts: ThreadPost[];
  lastPage: number;
}
