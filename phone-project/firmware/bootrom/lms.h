/* LMS / HSS signature verification (RFC 8554), SHA-256, n = 32. Verify only. */
#ifndef STRATA_LMS_H
#define STRATA_LMS_H
#include <stddef.h>
#include <stdint.h>

#define LMS_PUB_LEN 56u                 /* type, otstype, I[16], T1[32] */
#define HSS_PUB_LEN (4u + LMS_PUB_LEN)  /* levels, then the top LMS public key */

/* Return 1 if `sig` is a valid HSS signature of `msg` under `pub`, else 0. */
int hss_verify(const uint8_t *pub, size_t pub_len, const uint8_t *msg, size_t msg_len,
               const uint8_t *sig, size_t sig_len);
#endif
