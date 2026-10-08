#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>
#import <AVFoundation/AVFoundation.h>
#import <UIKit/UIKit.h>
#import <sys/socket.h>
#import <netinet/in.h>
#import <arpa/inet.h>
#import <unistd.h>

@interface MidideRuntime : RCTEventEmitter <RCTBridgeModule>
@property(nonatomic) int serverFD;
@property(nonatomic, copy) NSString *origin;
@property(nonatomic, copy) NSString *token;
@property(nonatomic, copy) NSString *assetRoot;
@property(nonatomic) BOOL observing;
@property(nonatomic, strong) dispatch_queue_t acceptQueue;
@property(nonatomic, strong) dispatch_queue_t clientQueue;
@property(nonatomic, strong) dispatch_semaphore_t clientSlots;
@end

@implementation MidideRuntime
RCT_EXPORT_MODULE();
+ (BOOL)requiresMainQueueSetup { return NO; }
- (instancetype)init {
  if ((self = [super init])) {
    _serverFD = -1;
    _acceptQueue = dispatch_queue_create("midide.loopback.accept", DISPATCH_QUEUE_SERIAL);
    _clientQueue = dispatch_queue_create("midide.loopback.client", DISPATCH_QUEUE_CONCURRENT);
    _clientSlots = dispatch_semaphore_create(4);
    NSNotificationCenter *nc = [NSNotificationCenter defaultCenter];
    [nc addObserver:self selector:@selector(interrupted:) name:AVAudioSessionInterruptionNotification object:nil];
    [nc addObserver:self selector:@selector(routeChanged:) name:AVAudioSessionRouteChangeNotification object:nil];
    [nc addObserver:self selector:@selector(background:) name:UIApplicationWillResignActiveNotification object:nil];
  }
  return self;
}
- (NSArray<NSString *> *)supportedEvents { return @[@"MidideLifecycle"]; }
- (void)startObserving { self.observing = YES; }
- (void)stopObserving { self.observing = NO; }
- (void)panic:(NSString *)reason { if (self.observing) [self sendEventWithName:@"MidideLifecycle" body:@{@"reason": reason}]; }
- (void)interrupted:(NSNotification *)note {
  if ([note.userInfo[AVAudioSessionInterruptionTypeKey] unsignedIntegerValue] == AVAudioSessionInterruptionTypeBegan) [self panic:@"audio-interruption"];
}
- (void)routeChanged:(NSNotification *)note {
  AVAudioSessionRouteChangeReason reason = [note.userInfo[AVAudioSessionRouteChangeReasonKey] unsignedIntegerValue];
  // Our explicit activation changes the category; that is not a lost output route.
  if (reason != AVAudioSessionRouteChangeReasonCategoryChange) [self panic:@"audio-route-change"];
}
- (void)background:(NSNotification *)note {
  [self panic:@"background"];
  [[AVAudioSession sharedInstance] setActive:NO withOptions:AVAudioSessionSetActiveOptionNotifyOthersOnDeactivation error:nil];
}
RCT_EXPORT_METHOD(start:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  @synchronized(self) {
    if (self.origin) { resolve(self.origin); return; }
    NSString *root = [[NSBundle mainBundle] pathForResource:@"midide" ofType:nil];
    if (!root || ![[NSFileManager defaultManager] fileExistsAtPath:[root stringByAppendingPathComponent:@"index.html"]]) {
      reject(@"ASSETS_UNAVAILABLE", @"Offline bundle missing; run pnpm bundle:mobile at project root.", nil); return;
    }
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    int reuse = 1; if (fd >= 0) setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &reuse, sizeof(reuse));
    struct sockaddr_in addr = {0};
    addr.sin_family = AF_INET; addr.sin_port = htons(18767); addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    if (fd < 0 || bind(fd, (struct sockaddr *)&addr, sizeof(addr)) < 0 || listen(fd, 8) < 0) {
      if (fd >= 0) close(fd); reject(@"SERVER_START", @"Cannot open the local resource service", nil); return;
    }
    socklen_t length = sizeof(addr);
    getsockname(fd, (struct sockaddr *)&addr, &length);
    self.serverFD = fd; self.assetRoot = root; self.token = [[NSUUID UUID] UUIDString];
    self.origin = [NSString stringWithFormat:@"http://127.0.0.1:%u/%@/", ntohs(addr.sin_port), self.token];
    dispatch_async(self.acceptQueue, ^{
      while (self.serverFD == fd) {
        int client = accept(fd, NULL, NULL);
        if (client < 0) break;
        if (dispatch_semaphore_wait(self.clientSlots, DISPATCH_TIME_NOW) != 0) { close(client); continue; }
        dispatch_async(self.clientQueue, ^{
          @autoreleasepool { [self serveClient:client]; }
          close(client); dispatch_semaphore_signal(self.clientSlots);
        });
      }
    });
    NSLog(@"Midide bundled local origin: %@", self.origin);
    resolve(self.origin);
  }
}
- (NSString *)mime:(NSString *)path {
  NSDictionary *types = @{@"html": @"text/html; charset=utf-8", @"js": @"text/javascript; charset=utf-8", @"mjs": @"text/javascript; charset=utf-8", @"css": @"text/css; charset=utf-8", @"json": @"application/json", @"wasm": @"application/wasm", @"svg": @"image/svg+xml", @"png": @"image/png", @"woff2": @"font/woff2", @"txt": @"text/plain; charset=utf-8"};
  return types[path.pathExtension] ?: @"application/octet-stream";
}
- (void)respond:(int)fd status:(int)status type:(NSString *)type body:(NSData *)body {
  NSString *headers = [NSString stringWithFormat:@"HTTP/1.1 %d OK\r\nContent-Type: %@\r\nContent-Length: %lu\r\nConnection: close\r\nX-Content-Type-Options: nosniff\r\nCache-Control: no-store\r\nContent-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; worker-src 'self' blob:; connect-src 'self'; media-src 'self' blob:; frame-src 'none'; object-src 'none'; base-uri 'self'\r\n\r\n", status, type, (unsigned long)body.length];
  for (NSData *chunk in @[[headers dataUsingEncoding:NSUTF8StringEncoding], body]) {
    const uint8_t *bytes = chunk.bytes; NSUInteger left = chunk.length;
    while (left > 0) { ssize_t n = send(fd, bytes, left, 0); if (n <= 0) return; bytes += n; left -= n; }
  }
}
- (void)serveClient:(int)fd {
  int noSigPipe = 1; setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &noSigPipe, sizeof(noSigPipe));
  struct timeval timeout = {3, 0}; setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &timeout, sizeof(timeout)); setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &timeout, sizeof(timeout));
  NSMutableData *header = [NSMutableData data];
  while (header.length < 8192) {
    uint8_t byte; if (recv(fd, &byte, 1, 0) <= 0) return;
    [header appendBytes:&byte length:1];
    if (header.length >= 4 && memcmp((const uint8_t *)header.bytes + header.length - 4, "\r\n\r\n", 4) == 0) break;
  }
  NSString *request = [[NSString alloc] initWithData:header encoding:NSUTF8StringEncoding];
  if (!request || ![request hasSuffix:@"\r\n\r\n"]) return;
  NSArray *first = [[request componentsSeparatedByString:@"\r\n"][0] componentsSeparatedByString:@" "];
  NSData *empty = [NSData data];
  if (first.count != 3 || ![first[0] isEqual:@"GET"]) { [self respond:fd status:405 type:@"text/plain" body:empty]; return; }
  NSString *raw = [first[1] componentsSeparatedByString:@"?"][0];
  NSString *prefix = [NSString stringWithFormat:@"/%@/", self.token];
  if (![raw hasPrefix:prefix]) { [self respond:fd status:404 type:@"text/plain" body:empty]; return; }
  NSString *path = [[raw substringFromIndex:prefix.length] stringByRemovingPercentEncoding];
  if (path.length == 0) path = @"index.html";
  NSCharacterSet *allowed = [NSCharacterSet characterSetWithCharactersInString:@"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_./-"];
  BOOL safe = path && [path rangeOfCharacterFromSet:allowed.invertedSet].location == NSNotFound;
  for (NSString *part in [path componentsSeparatedByString:@"/"]) if ([part isEqual:@".."] || [part isEqual:@"."] || part.length == 0) safe = NO;
  if (!safe) { [self respond:fd status:403 type:@"text/plain" body:empty]; return; }
  NSString *file = [self.assetRoot stringByAppendingPathComponent:path];
  NSString *resolved = [file stringByResolvingSymlinksInPath];
  if (![resolved hasPrefix:[self.assetRoot stringByAppendingString:@"/"]]) { [self respond:fd status:403 type:@"text/plain" body:empty]; return; }
  NSData *body = [NSData dataWithContentsOfFile:file];
  [self respond:fd status:body ? 200 : 404 type:[self mime:path] body:body ?: empty];
}
RCT_EXPORT_METHOD(activateAudio:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  AVAudioSession *session = [AVAudioSession sharedInstance]; NSError *error;
  if (![session setCategory:AVAudioSessionCategoryPlayback mode:AVAudioSessionModeDefault options:0 error:&error] || ![session setActive:YES error:&error]) {
    reject(@"AUDIO_SESSION", error.localizedDescription, error); return;
  }
  resolve(@YES);
}
RCT_EXPORT_METHOD(deactivateAudio:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  [[AVAudioSession sharedInstance] setActive:NO withOptions:AVAudioSessionSetActiveOptionNotifyOthersOnDeactivation error:nil]; resolve(@YES);
}
RCT_EXPORT_METHOD(stop) {
  @synchronized(self) { if (self.serverFD >= 0) { shutdown(self.serverFD, SHUT_RDWR); close(self.serverFD); self.serverFD = -1; } self.origin = nil; }
}
- (void)invalidate { [self stop]; [[NSNotificationCenter defaultCenter] removeObserver:self]; [super invalidate]; }
@end
