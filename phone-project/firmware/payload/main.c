/* Stand-in for the second boot stage (OpenSBI / U-Boot SPL on the product).
 * It only proves that control arrived here after verification. */
#include <stdint.h>
#define UART_BASE     0x10000000UL
#define TEST_FINISHER 0x00100000UL

static void puts_(const char *s)
{
    volatile uint8_t *u = (volatile uint8_t *)UART_BASE;
    while (*s) { while (!(u[5] & 0x20)) { } u[0] = (uint8_t)*s++; }
}

void main(void)
{
    puts_("STAGE2: running verified second stage\n");
    *(volatile uint32_t *)TEST_FINISHER = 0x5555u;
    for (;;) { }
}
