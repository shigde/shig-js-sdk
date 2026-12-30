import {Injectable} from '@angular/core';
import {HttpClient, HttpContext, HttpParams} from '@angular/common/http';
import {map, Observable} from 'rxjs';
import {ApiResponse, ChannelContentPage, ChannelContentQuery, RecordedVideo, RecordedVideoPreview, StreamPreview} from '../entities';
import {ParameterService} from './parameter.service';
import {SkipLoading} from '../interceptors/loading.interceptor';

@Injectable({providedIn: 'root'})
export class ChannelContentService {
  constructor(private http: HttpClient, private params: ParameterService) {}

  getStreams(channel: string, query: ChannelContentQuery = {}): Observable<ChannelContentPage<StreamPreview>> {
    return this.streamPage(channel, query, false);
  }

  getOwnedStreams(channel: string, query: ChannelContentQuery = {}): Observable<ChannelContentPage<StreamPreview>> {
    return this.streamPage(channel, query, true);
  }

  private streamPage(channel: string, query: ChannelContentQuery, owned: boolean): Observable<ChannelContentPage<StreamPreview>> {
    return this.page<StreamPreview>(channel, 'streams', query, owned).pipe(map(page => ({...page, items: page.items.map(item => {
      const raw = item as StreamPreview & {startTime?: string | null; endTime?: string | null};
      return {...item, date: this.date(item.date)!, start_time: this.date(raw.startTime ?? item.start_time), end_time: this.date(raw.endTime ?? item.end_time)};
    })})));
  }

  getReplays(channel: string, query: ChannelContentQuery = {}): Observable<ChannelContentPage<RecordedVideoPreview>> {
    return this.page<RecordedVideoPreview>(channel, 'replays', query).pipe(map(page => ({...page, items: page.items.map(item => ({
      ...item, date: this.date(item.date)!, startTime: this.date(item.startTime), endTime: this.date(item.endTime)
    }))})));
  }

  getOwnedReplays(channel: string, query: ChannelContentQuery = {}): Observable<ChannelContentPage<RecordedVideo>> {
    return this.page<RecordedVideo>(channel, 'replays', query, true);
  }

  private page<T>(channel: string, kind: string, query: ChannelContentQuery, owned = false): Observable<ChannelContentPage<T>> {
    let params = new HttpParams().set('limit', query.limit ?? 12);
    if (query.q?.trim()) params = params.set('q', query.q.trim());
    if (query.cursor) params = params.set('cursor', query.cursor);
    if (query.filter) params = params.set('filter', query.filter);
    if (owned) params = params.set('owned', true);
    return this.http.get<ApiResponse<ChannelContentPage<T>>>(`${this.params.API_PREFIX}/pub/channel/${encodeURIComponent(channel)}/${kind}`, {
      params, context: new HttpContext().set(SkipLoading, true)
    }).pipe(map(response => response.data));
  }

  private date(value: Date | string | null | undefined): Date | null {
    return typeof value === 'string' ? new Date(/(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? value : `${value}Z`) : value ?? null;
  }
}
