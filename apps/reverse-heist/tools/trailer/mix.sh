#!/usr/bin/env bash
# Puts the composed picture (out/trailer-video.mp4, a near-lossless intermediate) and the score
# together, levelled to -14 LUFS with a -1.5 dB true-peak ceiling:
#   out/reverse-heist-trailer.mp4      high quality, for uploading to YouTube and the like
#   out/reverse-heist-trailer-web.mp4  lighter, for the web and for sending around
set -euo pipefail
cd "$(dirname "$0")/out"
measure=$(ffmpeg -hide_banner -nostats -i score.wav -af loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json -f null - 2>&1 | sed -n '/^{/,/^}/p')
get() { echo "$measure" | grep "\"$1\"" | sed 's/.*: "\(.*\)".*/\1/'; }
filter="loudnorm=I=-14:TP=-1.5:LRA=11:measured_I=$(get input_i):measured_TP=$(get input_tp):measured_LRA=$(get input_lra):measured_thresh=$(get input_thresh):offset=$(get target_offset):linear=true"
ffmpeg -hide_banner -loglevel error -y -i score.wav -af "$filter" -ar 48000 -c:a pcm_s24le score-levelled.wav
enc() { # out crf maxrate
  ffmpeg -hide_banner -loglevel error -y -i trailer-video.mp4 -i score-levelled.wav -map 0:v -map 1:a \
    -c:v libx264 -preset slow -crf "$2" -maxrate "$3" -bufsize "$(( ${3%M} * 2 ))M" -pix_fmt yuv420p -profile:v high -level 4.1 \
    -c:a aac -b:a 256k -ar 48000 -movflags +faststart -shortest "$1"
}
enc reverse-heist-trailer.mp4 19 14M
enc reverse-heist-trailer-web.mp4 23 6M
ls -la reverse-heist-trailer.mp4 reverse-heist-trailer-web.mp4
ffmpeg -hide_banner -nostats -i reverse-heist-trailer-web.mp4 -af ebur128=peak=true -f null - 2>&1 | grep -A 12 "Summary" | grep -E "I:|Peak:|LRA:"
