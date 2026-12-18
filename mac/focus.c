// Locks or frees the focus of a Logitech C920 style webcam over USB (UVC camera terminal controls).
// focus            -> prints: auto=0|1 at=N min=N max=N
// focus auto       -> autofocus on
// focus N          -> autofocus off, lens to N (0 = far, 250 = very near)
// build: clang -O2 -o noboard-focus focus.c -framework IOKit -framework CoreFoundation
#include <IOKit/IOKitLib.h>
#include <IOKit/IOCFPlugIn.h>
#include <IOKit/usb/IOUSBLib.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
static IOUSBDeviceInterface **dev;
static int req(int set, int code, int selector, int len, int *value) {
  unsigned char b[2] = { *value & 255, *value >> 8 & 255 };
  IOUSBDevRequest r = { set ? 0x21 : 0xA1, code, selector << 8, 1 << 8, len, b, 0 };   // camera terminal 1, control interface 0
  IOReturn e = (*dev)->DeviceRequest(dev, &r);
  if (!set) *value = len == 2 ? b[0] | b[1] << 8 : b[0];
  return e;
}
int main(int n, char **a) {
  io_iterator_t it; io_service_t s; int found = 0;
  IOServiceGetMatchingServices(kIOMainPortDefault, IOServiceMatching("IOUSBHostDevice"), &it);
  while (!found && (s = IOIteratorNext(it))) {
    IOCFPlugInInterface **p = 0; SInt32 score; UInt16 v = 0, d = 0;
    if (!IOCreatePlugInInterfaceForService(s, kIOUSBDeviceUserClientTypeID, kIOCFPlugInInterfaceID, &p, &score) && p) {
      (*p)->QueryInterface(p, CFUUIDGetUUIDBytes(kIOUSBDeviceInterfaceID), (void **)&dev); (*p)->Release(p);
      if (dev) { (*dev)->GetDeviceVendor(dev, &v); (*dev)->GetDeviceProduct(dev, &d);
        found = v == 0x046d && (d == 0x082d || d == 0x0892 || d == 0x08e5 || d == 0x085c); if (!found) { (*dev)->Release(dev); dev = 0; } }
    }
    IOObjectRelease(s);
  }
  if (!found) { fprintf(stderr, "no Logitech C920 found\n"); return 2; }
  int e = 0, on, at = 0, lo = 0, hi = 0;
  if (n > 1) {
    on = !strcmp(a[1], "auto"); e = req(1, 1, 0x08, 1, &on);
    if (!on && !e) { char *end; long x = strtol(a[1], &end, 10); if (*end || x < 0 || x > 255) { fprintf(stderr, "a number from 0 to 255, or auto\n"); return 1; } at = (int)x; e = req(1, 1, 0x06, 2, &at); }
  }
  on = at = 0; e |= req(0, 0x81, 0x08, 1, &on); e |= req(0, 0x81, 0x06, 2, &at); req(0, 0x82, 0x06, 2, &lo); req(0, 0x83, 0x06, 2, &hi);
  if (e) { fprintf(stderr, "camera refused: 0x%x\n", e); return 3; }
  printf("auto=%d at=%d min=%d max=%d\n", on, at, lo, hi); return 0;
}
