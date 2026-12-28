import {Injectable} from '@angular/core';
import {HttpClient, HttpContext, HttpErrorResponse, HttpHeaders} from '@angular/common/http';
import {map, Observable, takeWhile, throwError} from 'rxjs';
import {ApiResponse, FollowRequest, FollowRequestPage} from '../entities';
import {ParameterService} from './parameter.service';
import {PollingService, PollState} from './polling.service';

/** Administrator-only federation management. All authorization stays on the server. */
@Injectable({providedIn: 'root'})
export class FederationService {
  private readonly headers = new HttpHeaders({Accept: 'application/json'});

  constructor(private http: HttpClient, private params: ParameterService, private polling: PollingService) {}

  /** Pending requests only, oldest first; the server supplies the page limit and total. */
  getPendingFollowRequests(offset = 0): Observable<FollowRequestPage> {
    return this.pending(offset);
  }

  getFollowRequest(id: number): Observable<FollowRequest> {
    return this.detail(id);
  }

  /** Success confirms the saved decision; delivery can still be pending or fail separately. */
  acceptFollowRequest(id: number): Observable<FollowRequest> { return this.decide(id, 'accept'); }
  rejectFollowRequest(id: number): Observable<FollowRequest> { return this.decide(id, 'reject'); }

  watchPendingFollowRequests(offset = 0): Observable<PollState<FollowRequestPage>> {
    if (!Number.isSafeInteger(offset) || offset < 0) return throwError(() => new RangeError('Invalid offset'));
    return this.polling.watch({
      key: `admin-federation-follow-requests:${offset}`, intervalMs: 15000, requiresSession: true,
      load: context => this.pending(offset, context),
    }).pipe(
      map(state => this.fatal(state.error) ? {...state, data: null, loading: false} : state),
      takeWhile(state => !this.fatal(state.error), true),
    );
  }

  /** Poll only while subscribed; stop after a terminal delivery result or loss of access. */
  watchFollowRequest(id: number): Observable<PollState<FollowRequest>> {
    if (!this.validId(id)) return throwError(() => new RangeError('Invalid Follow request ID'));
    const settled = (state: PollState<FollowRequest>): boolean => this.fatal(state.error) ||
      !!state.data && state.data.status !== 'pending' &&
      (!state.data.delivery || ['delivered', 'failed'].includes(state.data.delivery.status));
    return this.polling.watch({
      key: `admin-federation-follow-request:${id}`, intervalMs: 5000, requiresSession: true,
      load: context => this.detail(id, context),
    }).pipe(
      map(state => this.fatal(state.error) ? {...state, data: null, loading: false} :
        settled(state) ? {...state, loading: false} : state),
      takeWhile(state => !settled(state), true),
    );
  }

  private pending(offset: number, context?: HttpContext): Observable<FollowRequestPage> {
    if (!Number.isSafeInteger(offset) || offset < 0) return throwError(() => new RangeError('Invalid offset'));
    return this.http.get<ApiResponse<FollowRequestPage>>(this.url(), {
      headers: this.headers, params: {offset}, context,
    }).pipe(map(response => response.data));
  }

  private detail(id: number, context?: HttpContext): Observable<FollowRequest> {
    if (!this.validId(id)) return throwError(() => new RangeError('Invalid Follow request ID'));
    return this.http.get<ApiResponse<FollowRequest>>(`${this.url()}/${id}`, {headers: this.headers, context})
      .pipe(map(response => response.data));
  }

  private decide(id: number, action: 'accept' | 'reject'): Observable<FollowRequest> {
    if (!this.validId(id)) return throwError(() => new RangeError('Invalid Follow request ID'));
    return this.http.post<ApiResponse<FollowRequest>>(`${this.url()}/${id}/${action}`, null, {headers: this.headers})
      .pipe(map(response => response.data));
  }

  private url(): string { return `${this.params.API_PREFIX}/admin/federation/follow-requests`; }
  private validId(id: number): boolean { return Number.isSafeInteger(id) && id > 0; }
  private fatal(error: unknown): boolean {
    return error instanceof HttpErrorResponse && [401, 403, 404].includes(error.status);
  }
}
