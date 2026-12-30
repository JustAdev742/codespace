/* Host-side unit test of the boot ROM's SHA-256 and HSS verifier.
 * usage: host_test pub.bin msg.bin sig.bin  -> prints VALID or INVALID. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "../bootrom/lms.h"
#include "../bootrom/sha256.h"

static uint8_t *slurp(const char *path, size_t *len)
{
    FILE *f = fopen(path, "rb");
    if (!f) { perror(path); exit(2); }
    fseek(f, 0, SEEK_END); *len = (size_t)ftell(f); rewind(f);
    uint8_t *b = malloc(*len + 1);
    if (fread(b, 1, *len, f) != *len) exit(2);
    fclose(f);
    return b;
}

int main(int argc, char **argv)
{
    if (argc == 2 && !strcmp(argv[1], "--sha")) {       /* SHA-256("abc"), FIPS 180-4 example */
        sha256_ctx c; uint8_t d[32];
        sha256_init(&c); sha256_update(&c, (const uint8_t *)"abc", 3); sha256_final(&c, d);
        for (int i = 0; i < 32; i++) printf("%02x", d[i]);
        printf("\n");
        return 0;
    }
    if (argc != 4) return 2;
    size_t pl, ml, sl;
    uint8_t *p = slurp(argv[1], &pl), *m = slurp(argv[2], &ml), *s = slurp(argv[3], &sl);
    puts(hss_verify(p, pl, m, ml, s, sl) ? "VALID" : "INVALID");
    return 0;
}
