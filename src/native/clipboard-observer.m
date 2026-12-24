// Only read source metadata on a change. Never query browser tabs, titles or history.
#import <AppKit/AppKit.h>
#include <unistd.h>

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        pid_t parent = getppid();
        BOOL names = argc == 2 && strcmp(argv[1], "--names") == 0;
        NSPasteboard *board = [NSPasteboard generalPasteboard];
        __block NSInteger previous = board.changeCount;
        __block NSTimeInterval last = NSDate.timeIntervalSinceReferenceDate;
        puts("{}");
        fflush(stdout);
        NSTimer *timer = [NSTimer scheduledTimerWithTimeInterval:0.2 repeats:YES block:^(NSTimer *sender) {
            @autoreleasepool {
                if (getppid() != parent || parent == 1) exit(0);
                NSTimeInterval now = NSDate.timeIntervalSinceReferenceDate;
                BOOL recent = now - last < 2.0;
                last = now;
                NSInteger change = board.changeCount;
                if (change == previous) return;
                previous = change;
                NSString *name = @"";
                NSString *address = @"";
                if (names && recent) {
                    NSRunningApplication *app = NSWorkspace.sharedWorkspace.frontmostApplication;
                    if (app.processIdentifier != parent && ![app.bundleIdentifier isEqualToString:@"com.agentnotch.app"])
                        name = app.localizedName ?: @"";
                    // Chromium supplies an explicit source URL on some copies. A link
                    // copied as text or public.url may point elsewhere, so never infer it.
                    NSString *key = @"org.chromium.source-url";
                    if ([board.types containsObject:key]) {
                        NSString *raw = [board stringForType:key];
                        if (raw.length && raw.length <= 8192) {
                            NSURLComponents *url = [NSURLComponents componentsWithString:raw];
                            if (url.host.length && [@[@"https",@"http"] containsObject:url.scheme.lowercaseString]) {
                                url.user = nil;
                                url.password = nil;
                                url.query = nil;
                                url.fragment = nil;
                                address = url.string ?: @"";
                            }
                        }
                    }
                }
                if (board.changeCount != change) return;
                NSNumber *observed = @((long long)((now + NSTimeIntervalSince1970) * 1000));
                NSData *data = [NSJSONSerialization dataWithJSONObject:@{@"app":name, @"address":address, @"observed":observed}
                                                            options:0 error:nil];
                if (data) {
                    fwrite(data.bytes, 1, data.length, stdout);
                    putchar('\n');
                    fflush(stdout);
                }
            }
        }];
        timer.tolerance = 0.03;
        [NSRunLoop.currentRunLoop run];
    }
    return 0;
}
