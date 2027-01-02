export type ActivityPubActorType = 'Application' | 'Group' | 'Organization' | 'Person' | 'Service';
export type FollowRequestStatus = 'pending' | 'accepted' | 'rejected';
export type FollowDeliveryStatus = 'pending' | 'sending' | 'delivered' | 'failed';

export interface FollowRequestActor {
  id: string;
  preferred_username: string;
  actor_type: ActivityPubActorType;
  domain: string;
}

export interface FollowResponseDelivery {
  activity_id: string;
  status: FollowDeliveryStatus;
  attempts: number;
  last_http_status: number | null;
  next_attempt_at: string | null;
  completed_at: string | null;
}

export interface FollowRequest {
  id: number;
  activity_id: string;
  follower: FollowRequestActor;
  target_actor_id: string;
  status: FollowRequestStatus;
  created_at: string;
  decided_at: string | null;
  decided_by_user_id: number | null;
  delivery: FollowResponseDelivery | null;
}

export interface FollowRequestPage {
  requests: FollowRequest[];
  total: number;
  offset: number;
  limit: number;
}

export interface FollowerPage {
  followers: FollowRequestActor[];
  total: number;
  offset: number;
  limit: number;
}

export interface FederatedServer {
  name: string;
  domain: string;
  actor_id?: string;
  handle?: string;
}

export interface FollowingServer extends FederatedServer {
  status: 'pending' | 'accepted' | 'rejected' | 'delivery_failed';
}

export interface FollowingPage {
  following: FollowingServer[];
  offset: number;
  next_offset: number | null;
}
