/* First program for the XiangShan test bench: prints, does some arithmetic the core
 * must get right (a multiply-accumulate checksum and a recursive call), and ends. */
#define REG(a) (*(volatile unsigned *)(unsigned long)(a))
#define CONSOLE 0x40600000u
#define FINISH  0x40600008u

static void puts_(const char *s) { while (*s) REG(CONSOLE) = (unsigned char)*s++; }
static void putx(unsigned long v)
{
    for (int i = 60; i >= 0; i -= 4) REG(CONSOLE) = "0123456789abcdef"[(v >> i) & 15];
}
static unsigned long fib(unsigned n) { return n < 2 ? n : fib(n - 1) + fib(n - 2); }

void main(void)
{
    unsigned long sum = 0;
    for (unsigned long i = 1; i <= 1000; i++) sum += i * i * 2654435761ul;
    unsigned long f = fib(15);
    puts_("XiangShan MinimalConfig: hello\nchecksum "); putx(sum); puts_("\nfib(15) "); putx(f); puts_("\n");
    REG(FINISH) = (sum == 333833500ul * 2654435761ul && f == 610) ? 1 : 0;
    for (;;) { }
}
