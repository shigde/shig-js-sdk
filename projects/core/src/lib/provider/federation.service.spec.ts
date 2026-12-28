import {TestBed} from '@angular/core/testing';
import {HttpErrorResponse, provideHttpClient} from '@angular/common/http';
import {HttpTestingController, provideHttpClientTesting} from '@angular/common/http/testing';
import {Observable, Subject} from 'rxjs';
import {FollowRequest} from '../entities';
import {FederationService} from './federation.service';
import {PollingService, PollState} from './polling.service';
import {ParameterService} from './parameter.service';

describe('FederationService', () => {
  const pending: FollowRequest = {
    id: 42, activity_id: 'https://remote.example/follow/42',
    follower: {id: 'https://remote.example/actor', preferred_username: 'remote', actor_type: 'Application', domain: 'remote.example'},
    target_actor_id: 'https://local.example/federation/accounts/shig', status: 'pending',
    created_at: '2026-12-28T10:00:00Z', decided_at: null, decided_by_user_id: null, delivery: null,
  };
  const state = (data: FollowRequest | null, error: unknown = null): PollState<FollowRequest> =>
    ({data, error, loading: true, updatedAt: data ? 1 : null});
  let service: FederationService;
  let http: HttpTestingController;
  let polling: jasmine.SpyObj<PollingService>;

  beforeEach(() => {
    polling = jasmine.createSpyObj('PollingService', ['watch']);
    TestBed.configureTestingModule({providers: [provideHttpClient(), provideHttpClientTesting(),
      {provide: PollingService, useValue: polling}, {provide: ParameterService, useValue: {API_PREFIX: '/api'}},
    ]});
    service = TestBed.inject(FederationService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('loads the pending page with the offset and unwraps the response', () => {
    const page = {requests: [pending], total: 51, offset: 50, limit: 50};
    service.getPendingFollowRequests(50).subscribe(value => expect(value).toEqual(page));
    const request = http.expectOne(req => req.url === '/api/admin/federation/follow-requests');
    expect(request.request.method).toBe('GET');
    expect(request.request.params.get('offset')).toBe('50');
    request.flush({message: 'ok', data: page});
  });

  it('loads details through the configured API prefix', () => {
    TestBed.inject(ParameterService).API_PREFIX = '/backend/api';
    service.getFollowRequest(42).subscribe(value => expect(value).toEqual(pending));
    http.expectOne('/backend/api/admin/federation/follow-requests/42').flush({message: 'ok', data: pending});
  });

  it('posts accept and reject without a JSON body and preserves delivery state', () => {
    for (const action of ['accept', 'reject'] as const) {
      const request = {...pending, status: action === 'accept' ? 'accepted' as const : 'rejected' as const,
        delivery: {activity_id: 'https://local.example/federation/activities/1', status: 'pending' as const,
          attempts: 0, last_http_status: null, next_attempt_at: '2026-12-28T10:00:00Z', completed_at: null}};
      (action === 'accept' ? service.acceptFollowRequest(42) : service.rejectFollowRequest(42))
        .subscribe(value => expect(value).toEqual(request));
      const httpRequest = http.expectOne(`/api/admin/federation/follow-requests/42/${action}`);
      expect(httpRequest.request.method).toBe('POST');
      expect(httpRequest.request.body).toBeNull();
      httpRequest.flush({message: 'ok', data: request});
    }
  });

  it('propagates decision conflicts instead of retrying the mutation', () => {
    service.acceptFollowRequest(42).subscribe({next: () => fail('Expected conflict'), error: error => expect(error.status).toBe(409)});
    http.expectOne('/api/admin/federation/follow-requests/42/accept').flush({}, {status: 409, statusText: 'Conflict'});
    http.expectNone('/api/admin/federation/follow-requests/42/accept');
  });

  it('rejects invalid IDs and offsets without sending a request', () => {
    for (const id of [0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
      const calls: Observable<unknown>[] = [service.getFollowRequest(id), service.acceptFollowRequest(id), service.rejectFollowRequest(id), service.watchFollowRequest(id)];
      for (const call of calls) {
        call.subscribe({next: () => fail('Invalid ID'), error: error => expect(error instanceof RangeError).toBeTrue()});
      }
    }
    service.getPendingFollowRequests(-1).subscribe({error: error => expect(error instanceof RangeError).toBeTrue()});
    expect(polling.watch).not.toHaveBeenCalled();
  });

  it('uses the existing demand-driven scheduler and stops on terminal delivery', () => {
    const changes = new Subject<PollState<FollowRequest>>();
    polling.watch.and.returnValue(changes);
    const values: PollState<FollowRequest>[] = [];
    const subscription = service.watchFollowRequest(42).subscribe(value => values.push(value));
    expect(polling.watch).toHaveBeenCalledWith(jasmine.objectContaining({key: 'admin-federation-follow-request:42', intervalMs: 5000, requiresSession: true}));
    changes.next(state(pending));
    const delivery = {activity_id: 'https://local.example/activities/1', status: 'pending' as const, attempts: 1,
      last_http_status: 503, next_attempt_at: '2026-12-28T11:00:00Z', completed_at: null};
    changes.next(state({...pending, status: 'accepted', delivery}));
    expect(subscription.closed).toBeFalse();
    changes.next(state({...pending, status: 'accepted', delivery: {...delivery, status: 'delivered', completed_at: '2026-12-28T11:00:00Z'}}));
    expect(subscription.closed).toBeTrue();
    expect(values.at(-1)?.data?.delivery?.status).toBe('delivered');
    expect(values.at(-1)?.loading).toBeFalse();
    expect(changes.observers.length).toBe(0);
  });

  it('stops on failed delivery and on loss of access without returning stale data', () => {
    for (const error of [new HttpErrorResponse({status: 403}), new HttpErrorResponse({status: 404})]) {
      const changes = new Subject<PollState<FollowRequest>>();
      polling.watch.and.returnValue(changes);
      let last: PollState<FollowRequest> | undefined;
      const subscription = service.watchFollowRequest(42).subscribe(value => last = value);
      changes.next(state(pending));
      changes.next(state(pending, error));
      expect(subscription.closed).toBeTrue();
      expect(last?.data).toBeNull();
    }
    const changes = new Subject<PollState<FollowRequest>>();
    polling.watch.and.returnValue(changes);
    const subscription = service.watchFollowRequest(42).subscribe();
    changes.next(state({...pending, status: 'rejected', delivery: {activity_id: 'https://local.example/activities/2',
      status: 'failed', attempts: 1, last_http_status: 403, next_attempt_at: null, completed_at: '2026-12-28T11:00:00Z'}}));
    expect(subscription.closed).toBeTrue();
  });

  it('keeps retryable errors observable and releases the subscription on unsubscribe', () => {
    const changes = new Subject<PollState<FollowRequest>>();
    polling.watch.and.returnValue(changes);
    const subscription = service.watchFollowRequest(42).subscribe();
    changes.next(state(pending, new HttpErrorResponse({status: 503})));
    expect(subscription.closed).toBeFalse();
    subscription.unsubscribe();
    expect(changes.observers.length).toBe(0);
  });
});
