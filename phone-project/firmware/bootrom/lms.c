/* LMS / HSS verification, RFC 8554 Algorithms 4b, 6a and section 6.3.
 * No dynamic memory, no recursion, about 300 bytes of stack beyond the hash
 * contexts. Every length is checked before it is used: the signature is
 * attacker-controlled input to a mask ROM. */
#include "lms.h"
#include "sha256.h"

#define N 32u

static uint32_t rd32(const uint8_t *p)
{
    return (uint32_t)p[0] << 24 | (uint32_t)p[1] << 16 | (uint32_t)p[2] << 8 | p[3];
}

static int lmots_params(uint32_t type, unsigned *w, unsigned *p, unsigned *ls)
{
    switch (type) {
    case 1: *w = 1; *p = 265; *ls = 7; return 1;
    case 2: *w = 2; *p = 133; *ls = 6; return 1;
    case 3: *w = 4; *p = 67;  *ls = 4; return 1;
    case 4: *w = 8; *p = 34;  *ls = 0; return 1;
    default: return 0;
    }
}

static unsigned lms_height(uint32_t type)
{
    switch (type) {
    case 5: return 5;
    case 6: return 10;
    case 7: return 15;
    case 8: return 20;
    case 9: return 25;
    default: return 0;
    }
}

static unsigned coef(const uint8_t *s, unsigned i, unsigned w)
{
    return (s[(i * w) / 8] >> (8 - (w * (i % (8 / w)) + w))) & ((1u << w) - 1);
}

/* Length of the LMS signature starting at sig, or 0 if malformed / truncated. */
static size_t lms_sig_len(const uint8_t *sig, size_t avail)
{
    unsigned w, p, ls, h;
    if (avail < 8 || !lmots_params(rd32(sig + 4), &w, &p, &ls)) return 0;
    size_t off = 8 + N + (size_t)p * N;
    if (avail < off + 4) return 0;
    h = lms_height(rd32(sig + off));
    if (!h) return 0;
    size_t total = off + 4 + (size_t)h * N;
    return total <= avail ? total : 0;
}

static void h_begin(sha256_ctx *c, const uint8_t *id, uint32_t q, unsigned d16)
{
    uint8_t hdr[6] = {(uint8_t)(q >> 24), (uint8_t)(q >> 16), (uint8_t)(q >> 8), (uint8_t)q, (uint8_t)(d16 >> 8), (uint8_t)d16};
    sha256_init(c);
    sha256_update(c, id, 16);
    sha256_update(c, hdr, 6);
}

static int lms_verify(const uint8_t *pub, const uint8_t *msg, size_t msg_len, const uint8_t *sig, size_t sig_len)
{
    unsigned w, p, ls;
    uint32_t lms_type = rd32(pub), ots_type = rd32(pub + 4);
    const uint8_t *id = pub + 8, *t1 = pub + 24;
    unsigned h = lms_height(lms_type);
    if (!h || !lmots_params(ots_type, &w, &p, &ls)) return 0;
    if (lms_sig_len(sig, sig_len) != sig_len) return 0;
    uint32_t q = rd32(sig);
    if (rd32(sig + 4) != ots_type || q >= (1u << h)) return 0;
    const uint8_t *c = sig + 8, *y = sig + 8 + N;
    const uint8_t *tail = y + (size_t)p * N;
    if (rd32(tail) != lms_type) return 0;
    const uint8_t *path = tail + 4;

    sha256_ctx ctx, kctx;
    uint8_t qc[N + 2], tmp[N];
    h_begin(&ctx, id, q, 0x8181);                     /* D_MESG */
    sha256_update(&ctx, c, N);
    sha256_update(&ctx, msg, msg_len);
    sha256_final(&ctx, qc);
    unsigned sum = 0;
    for (unsigned i = 0; i < (N * 8) / w; i++) sum += ((1u << w) - 1) - coef(qc, i, w);
    sum <<= ls;
    qc[N] = (uint8_t)(sum >> 8);
    qc[N + 1] = (uint8_t)sum;

    h_begin(&kctx, id, q, 0x8080);                    /* D_PBLC */
    for (unsigned i = 0; i < p; i++) {
        for (unsigned k = 0; k < N; k++) tmp[k] = y[(size_t)i * N + k];
        for (unsigned j = coef(qc, i, w); j < (1u << w) - 1; j++) {
            uint8_t jb = (uint8_t)j;
            h_begin(&ctx, id, q, i);
            sha256_update(&ctx, &jb, 1);
            sha256_update(&ctx, tmp, N);
            sha256_final(&ctx, tmp);
        }
        sha256_update(&kctx, tmp, N);
    }
    sha256_final(&kctx, tmp);                         /* candidate LM-OTS public key */

    uint32_t node = (1u << h) + q;
    h_begin(&ctx, id, node, 0x8282);                  /* D_LEAF */
    sha256_update(&ctx, tmp, N);
    sha256_final(&ctx, tmp);
    for (unsigned i = 0; i < h; i++) {
        h_begin(&ctx, id, node >> 1, 0x8383);         /* D_INTR */
        if (node & 1) { sha256_update(&ctx, path + (size_t)i * N, N); sha256_update(&ctx, tmp, N); }
        else          { sha256_update(&ctx, tmp, N); sha256_update(&ctx, path + (size_t)i * N, N); }
        sha256_final(&ctx, tmp);
        node >>= 1;
    }
    unsigned diff = 0;
    for (unsigned k = 0; k < N; k++) diff |= (unsigned)(tmp[k] ^ t1[k]);
    return diff == 0;
}

int hss_verify(const uint8_t *pub, size_t pub_len, const uint8_t *msg, size_t msg_len,
               const uint8_t *sig, size_t sig_len)
{
    if (pub_len != HSS_PUB_LEN || sig_len < 4) return 0;
    uint32_t levels = rd32(pub), nspk = rd32(sig);
    if (levels < 1 || levels > 8 || nspk + 1 != levels) return 0;
    const uint8_t *key = pub + 4;
    size_t pos = 4;
    for (uint32_t i = 0; i < nspk; i++) {
        size_t n = lms_sig_len(sig + pos, sig_len - pos);
        if (!n || sig_len - pos - n < LMS_PUB_LEN) return 0;
        const uint8_t *next = sig + pos + n;
        if (!lms_verify(key, next, LMS_PUB_LEN, sig + pos, n)) return 0;
        key = next;
        pos += n + LMS_PUB_LEN;
    }
    return lms_verify(key, msg, msg_len, sig + pos, sig_len - pos);
}
