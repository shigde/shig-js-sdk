export interface ChannelContentPage<T> {
  items: T[];
  nextCursor: string | null;
}

export interface ChannelContentQuery {
  q?: string;
  limit?: 3 | 12;
  cursor?: string | null;
  filter?: 'programme' | 'live' | 'upcoming' | 'past' | 'all' | 'published' | 'unpublished';
}
