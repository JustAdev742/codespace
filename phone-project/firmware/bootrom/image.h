/* Signed boot image format, shared by the ROM and tools/mkimage.py.
 *
 *   offset 0    struct strata_image_header (64 bytes, little-endian)
 *   offset 64   u32 sig_len, u32 reserved
 *   offset 72   HSS signature (sig_len bytes) over the 64 header bytes
 *   then        zero padding to a 16-byte boundary
 *   then        payload (payload_len bytes), copied to load_addr before use
 *
 * The header carries the SHA-256 of the payload, so one signature covers the
 * version, the addresses and the payload. */
#ifndef STRATA_IMAGE_H
#define STRATA_IMAGE_H
#include <stdint.h>

#define STRATA_IMAGE_MAGIC 0x31525453u   /* "STR1" */

struct strata_image_header {
    uint32_t magic;
    uint32_t header_len;       /* 64 */
    uint32_t image_version;    /* monotonic; compared with the anti-rollback floor */
    uint32_t payload_len;
    uint64_t load_addr;
    uint64_t entry;
    uint8_t  payload_sha256[32];
};
#endif
