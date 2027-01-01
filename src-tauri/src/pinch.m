#import <WebKit/WebKit.h>

// Keep WKWebView at 1x. Route only magnification to the pane under the
// pointer, leaving ordinary scroll events to the native scroll views.
@interface YeetPinch : NSObject
@end

@implementation YeetPinch
+ (void)zoom:(NSMagnificationGestureRecognizer *)gesture {
    WKWebView *view = (WKWebView *)gesture.view;
    if (!view || gesture.state == NSGestureRecognizerStateCancelled) return;
    CGFloat delta = gesture.magnification;
    gesture.magnification = 0; // Each delivery is relative to the previous one.
    if (!delta) return;
    NSPoint point = [gesture locationInView:view];
    if (!view.isFlipped) point.y = NSHeight(view.bounds) - point.y;
    [view callAsyncJavaScript:
        @"document.elementFromPoint(x, y)?.dispatchEvent(new CustomEvent('yeet-pinch',"
         " {bubbles: true, detail: {x, y, delta}}))"
        arguments:@{@"x": @(point.x), @"y": @(point.y), @"delta": @(delta)}
        inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
}
@end

void yeet_install_pinch(WKWebView *view) {
    NSMagnificationGestureRecognizer *pinch = [[NSMagnificationGestureRecognizer alloc]
        initWithTarget:YeetPinch.class action:@selector(zoom:)];
    pinch.delaysMagnificationEvents = YES;
    [view addGestureRecognizer:pinch];
}
