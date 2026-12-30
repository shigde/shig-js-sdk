import {TestBed} from '@angular/core/testing';
import {HttpClient, provideHttpClient} from '@angular/common/http';
import {HttpTestingController, provideHttpClientTesting} from '@angular/common/http/testing';
import {ChannelContentService} from './channel-content.service';
import {ParameterService} from './parameter.service';

describe('ChannelContentService', () => {
  let service: ChannelContentService;
  let http: HttpTestingController;
  beforeEach(() => {
    TestBed.configureTestingModule({providers: [provideHttpClient(), provideHttpClientTesting(),
      {provide: ParameterService, useValue: {API_PREFIX: '/api'}}]});
    service = new ChannelContentService(TestBed.inject(HttpClient), TestBed.inject(ParameterService));
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('requests three filtered streams for Overview and normalises UTC dates', () => {
    service.getStreams('channel', {limit: 3, filter: 'live'}).subscribe(page => {
      expect(page.items[0].date.toISOString()).toBe('2026-12-30T12:00:00.000Z');
      expect(page.items[0].end_time).toBeNull();
    });
    const request = http.expectOne(req => req.url === '/api/pub/channel/channel/streams');
    expect(request.request.params.get('limit')).toBe('3');
    expect(request.request.params.get('filter')).toBe('live');
    request.flush({data: {items: [{uuid: 'live', date: '2026-12-30T12:00:00', startTime: null, endTime: null}], nextCursor: null}});
  });

  it('sends search and cursor to the server with a twelve-item page', () => {
    service.getReplays('channel', {q: ' music & news ', cursor: 'next'}).subscribe();
    const request = http.expectOne(req => req.url === '/api/pub/channel/channel/replays');
    expect(request.request.params.get('limit')).toBe('12');
    expect(request.request.params.get('q')).toBe('music & news');
    expect(request.request.params.get('cursor')).toBe('next');
    expect(request.request.params.has('owned')).toBeFalse();
    request.flush({data: {items: [], nextCursor: null}});
  });

  it('requests only the current channel archive instead of all owned videos', () => {
    service.getOwnedReplays('my-channel', {filter: 'unpublished'}).subscribe();
    const request = http.expectOne(req => req.url === '/api/pub/channel/my-channel/replays');
    expect(request.request.params.get('owned')).toBe('true');
    expect(request.request.params.get('filter')).toBe('unpublished');
    expect(request.request.params.get('limit')).toBe('12');
    request.flush({data: {items: [], nextCursor: null}});
  });

  it('requests twelve owned past streams with server search and cursor', () => {
    service.getOwnedStreams('my-channel', {filter: 'past', q: 'music', cursor: 'next'}).subscribe();
    const request = http.expectOne(req => req.url === '/api/pub/channel/my-channel/streams');
    expect(request.request.params.get('owned')).toBe('true');
    expect(request.request.params.get('filter')).toBe('past');
    expect(request.request.params.get('q')).toBe('music');
    expect(request.request.params.get('cursor')).toBe('next');
    expect(request.request.params.get('limit')).toBe('12');
    request.flush({data: {items: [], nextCursor: null}});
  });
});
