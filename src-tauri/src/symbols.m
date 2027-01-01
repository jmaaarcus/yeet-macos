#import <AppKit/AppKit.h>
#include <string.h>

// These template images are supplied by the running Mac. They aren't distributed
// in the web bundle. The renderer tints their alpha masks with the current color.
static NSString *renderSymbol(NSString *name) {
    NSImage *image = [NSImage imageWithSystemSymbolName:name accessibilityDescription:nil];
    if (!image) return nil;
    NSImageSymbolConfiguration *font =
        [NSImageSymbolConfiguration configurationWithPointSize:17 weight:NSFontWeightRegular];
    image = [image imageWithSymbolConfiguration:font];
    NSSize size = image.size;
    if (size.width <= 0 || size.height <= 0) return nil;
    CGFloat scale = MIN(1.0, 22.0 / MAX(size.width, size.height));
    size.width *= scale;
    size.height *= scale;
    NSBitmapImageRep *bitmap = [[NSBitmapImageRep alloc]
        initWithBitmapDataPlanes:nil pixelsWide:66 pixelsHigh:66 bitsPerSample:8
        samplesPerPixel:4 hasAlpha:YES isPlanar:NO colorSpaceName:NSDeviceRGBColorSpace
        bytesPerRow:0 bitsPerPixel:0];
    bitmap.size = NSMakeSize(22,22);
    NSGraphicsContext *context = [NSGraphicsContext graphicsContextWithBitmapImageRep:bitmap];
    if (!context) return nil;
    [NSGraphicsContext saveGraphicsState];
    @try {
        [NSGraphicsContext setCurrentContext:context];
        NSRect bounds = NSMakeRect((22-size.width)/2,(22-size.height)/2,size.width,size.height);
        [image drawInRect:bounds fromRect:NSZeroRect operation:NSCompositingOperationSourceOver fraction:1];
    } @finally {
        [NSGraphicsContext restoreGraphicsState];
    }
    NSData *png = [bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
    return [png base64EncodedStringWithOptions:0];
}

char *yeet_symbols(const char *requested) {
    @autoreleasepool {
        @try {
            NSMutableDictionary *out = [NSMutableDictionary dictionary];
            NSString *names = [NSString stringWithUTF8String:requested];
            for (NSString *name in [names componentsSeparatedByString:@","]) {
                NSString *symbol = renderSymbol(name);
                if (symbol) out[name] = symbol;
            }
            NSColor *accent = [NSColor.controlAccentColor colorUsingColorSpace:NSColorSpace.sRGBColorSpace];
            if (accent) out[@"accent"] = [NSString stringWithFormat:@"rgb(%.0f %.0f %.0f)",
                accent.redComponent*255,accent.greenComponent*255,accent.blueComponent*255];
            NSData *json = [NSJSONSerialization dataWithJSONObject:out options:0 error:nil];
            if (!json) return NULL;
            NSString *result = [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding];
            return strdup(result.UTF8String);
        } @catch (NSException *exception) {
            return NULL;
        }
    }
}
void yeet_free_symbols(char *value) { free(value); }

char *yeet_font_families(void) {
    @autoreleasepool {
        NSArray *families = NSFontManager.sharedFontManager.availableFontFamilies;
        NSData *json = [NSJSONSerialization dataWithJSONObject:families options:0 error:nil];
        if (!json) return NULL;
        NSString *result = [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding];
        return strdup(result.UTF8String);
    }
}

// Never fall back to permanent deletion when a volume has no Trash.
bool yeet_trash(const char *path) {
    @autoreleasepool {
        NSString *name = [NSString stringWithUTF8String:path];
        if (!name) return false;
        NSURL *file = [NSURL fileURLWithPath:name];
        return [[NSFileManager defaultManager] trashItemAtURL:file resultingItemURL:NULL error:NULL];
    }
}
