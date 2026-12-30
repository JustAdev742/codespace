/* Strata boot ROM: verify the next stage, then run it - or refuse.
 *
 * Order of checks (cheapest first, nothing trusted before it is checked):
 *   1. header magic, lengths and addresses inside fixed windows
 *   2. anti-rollback: image_version >= floor
 *   3. HSS/LMS signature over the header, under the root key in ROM
 *   4. payload copied to its load address, SHA-256 of the copy == header hash
 *   5. jump
 * The signature is checked before the payload is touched, so unauthenticated
 * lengths never drive the copy. */
#include <stddef.h>
#include <stdint.h>
#include "image.h"
#include "lms.h"
#include "platform.h"
#include "rootkey.h"
#include "sha256.h"

void *memcpy(void *d, const void *s, size_t n) { uint8_t *a = d; const uint8_t *b = s; while (n--) *a++ = *b++; return d; }
void *memset(void *d, int c, size_t n) { uint8_t *a = d; while (n--) *a++ = (uint8_t)c; return d; }
int memcmp(const void *x, const void *y, size_t n) { const uint8_t *a = x, *b = y; for (; n--; a++, b++) if (*a != *b) return *a - *b; return 0; }

static void putc_(char c)
{
    volatile uint8_t *u = (volatile uint8_t *)UART_BASE;
    while (!(u[5] & 0x20)) { }
    u[0] = (uint8_t)c;
}
static void puts_(const char *s) { while (*s) putc_(*s++); }
static void puthex(uint64_t v, int digits) { for (int i = digits - 1; i >= 0; i--) putc_("0123456789abcdef"[(v >> (4 * i)) & 15]); }

static void finish(uint32_t code)
{
    *(volatile uint32_t *)TEST_FINISHER = code ? ((code << 16) | 0x3333u) : 0x5555u;
    for (;;) { }
}

static void refuse(const char *why, uint32_t code)
{
    puts_(STAGE_TAG ": REFUSED - "); puts_(why); puts_("\n" STAGE_TAG ": halting; no code from the image was executed\n");
    finish(code);
}

void rom_trap(void) { refuse("unexpected trap", 9); }

static uint32_t le32(const uint8_t *p) { return (uint32_t)p[0] | (uint32_t)p[1] << 8 | (uint32_t)p[2] << 16 | (uint32_t)p[3] << 24; }

void rom_main(void)
{
    const uint8_t *img = (const uint8_t *)IMAGE_SLOT_ADDR;
    struct strata_image_header h;
    puts_("\n" STAGE_TAG ": Strata verified boot stage, HSS/LMS-SHA256\n");
    memcpy(&h, img, sizeof h);                       /* take one private copy; verify and use only that */

    if (h.magic != STRATA_IMAGE_MAGIC || h.header_len != sizeof h) refuse("no valid image header", 1);
    uint32_t sig_len = le32(img + sizeof h);
    size_t payload_off = (sizeof h + 8 + (size_t)sig_len + 15) & ~(size_t)15;
    if (sig_len == 0 || sig_len > MAX_SIG_LEN) refuse("signature length out of range", 2);
    if (h.payload_len == 0 || h.payload_len > IMAGE_SLOT_MAX || payload_off + h.payload_len > IMAGE_SLOT_MAX)
        refuse("payload length out of range", 2);
    if (h.load_addr < LOAD_WINDOW_LO || h.load_addr > LOAD_WINDOW_HI - h.payload_len ||
        h.entry < h.load_addr || h.entry >= h.load_addr + h.payload_len || (h.entry & 1))
        refuse("load or entry address outside the allowed window", 3);
    if (h.image_version < MIN_IMAGE_VERSION) refuse("image version below the anti-rollback floor", 4);

    puts_(STAGE_TAG ": image version "); puthex(h.image_version, 8); puts_(", payload "); puthex(h.payload_len, 8); puts_(" bytes\n");
    if (!hss_verify(ROOT_HSS_PUBLIC_KEY, sizeof ROOT_HSS_PUBLIC_KEY, (const uint8_t *)&h, sizeof h, img + sizeof h + 8, sig_len))
        refuse("signature does not verify under the root key", 5);
    puts_(STAGE_TAG ": signature valid\n");

    uint8_t *dst = (uint8_t *)h.load_addr;
    memcpy(dst, img + payload_off, h.payload_len);
    sha256_ctx c;
    uint8_t digest[32];
    sha256_init(&c);
    sha256_update(&c, dst, h.payload_len);
    sha256_final(&c, digest);
    unsigned diff = 0;
    for (int i = 0; i < 32; i++) diff |= (unsigned)(digest[i] ^ h.payload_sha256[i]);
    if (diff) {
        memset(dst, 0, h.payload_len);
        refuse("payload hash does not match the signed header", 6);
    }
    puts_(STAGE_TAG ": payload hash valid, entering next stage at "); puthex(h.entry, 16); puts_("\n");
    ((void (*)(unsigned long))h.entry)(0);             /* a0 = boot hart id, as the next stage's entry code expects */
    refuse("next stage returned", 7);
}
