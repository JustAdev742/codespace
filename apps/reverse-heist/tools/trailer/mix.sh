#!/usr/bin/env bash
# Puts the composed picture (out/trailer-video.mp4, a near-lossless intermediate) and the score
# together, levelled to -14 LUFS with a -1.5 dB true-peak ceiling:
#   out/reverse-heist-trailer.mp4      high quality, for uploading to YouTube and the like
#   out/reverse-heist-trailer-web.mp4  lighter, for the web and for sending around
# INTRO=path/to/ident.mp4 puts a studio ident (any size or frame rate, with its own sound) in front.
set -euo pipefail
cd "$(dirname "$0")/out"
FPS=30
lufs() { ffmpeg -hide_banner -nostats -i "$1" -af ebur128 -f null - 2>&1 | grep -A 3 "Integrated loudness" | grep "I:" | awk '{print $2}'; }
if [ -n "${INTRO:-}" ]; then
  # the ident's picture at the trailer's size and frame rate, its sound brought to the trailer's loudness
  ffmpeg -hide_banner -loglevel error -y -i "$INTRO" -vf "fps=$FPS,scale=1920:1080:force_original_aspect_ratio=decrease:flags=lanczos,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p" -an -c:v libx264 -preset slow -crf 12 intro-video.mp4
  frames=$(ffprobe -v error -count_frames -select_streams v:0 -show_entries stream=nb_read_frames -of csv=p=0 intro-video.mp4)
  dur=$(python3 -c "print($frames / $FPS)")
  gain=$(python3 -c "print(-14 - ($(lufs "$INTRO")))")
  ffmpeg -hide_banner -loglevel error -y -i "$INTRO" -vn -af "aresample=48000,volume=${gain}dB,apad,atrim=0:$dur" -ac 2 -c:a pcm_s24le intro-audio.wav
  ffmpeg -hide_banner -loglevel error -y -i intro-audio.wav -i score.wav -filter_complex "[0:a][1:a]concat=n=2:v=0:a=1[a]" -map "[a]" -c:a pcm_s24le program.wav
  printf "file 'intro-video.mp4'\nfile 'trailer-video.mp4'\n" > concat.txt
  video=(-f concat -safe 0 -i concat.txt)
  echo "ident: $frames frames ($dur s), sound moved ${gain} dB"
else
  cp score.wav program.wav
  video=(-i trailer-video.mp4)
fi
measure=$(ffmpeg -hide_banner -nostats -i program.wav -af loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json -f null - 2>&1 | sed -n '/^{/,/^}/p')
get() { echo "$measure" | grep "\"$1\"" | sed 's/.*: "\(.*\)".*/\1/'; }
filter="loudnorm=I=-14:TP=-1.5:LRA=11:measured_I=$(get input_i):measured_TP=$(get input_tp):measured_LRA=$(get input_lra):measured_thresh=$(get input_thresh):offset=$(get target_offset):linear=true"
# a limiter after the levelling keeps the peaks clear of the AAC encoder's overshoot
ffmpeg -hide_banner -loglevel error -y -i program.wav -af "$filter,alimiter=limit=0.7:attack=2:release=60:level=false" -ar 48000 -c:a pcm_s24le program-levelled.wav
enc() { # out crf maxrate
  ffmpeg -hide_banner -loglevel error -y "${video[@]}" -i program-levelled.wav -map 0:v -map 1:a \
    -c:v libx264 -preset slow -crf "$2" -maxrate "$3" -bufsize "$(( ${3%M} * 2 ))M" -pix_fmt yuv420p -profile:v high -level 4.1 -r "$FPS" \
    -c:a aac -b:a 256k -ar 48000 -movflags +faststart -shortest "$1"
}
enc reverse-heist-trailer.mp4 19 14M
enc reverse-heist-trailer-web.mp4 24 5M
ls -la reverse-heist-trailer.mp4 reverse-heist-trailer-web.mp4
ffmpeg -hide_banner -nostats -i reverse-heist-trailer-web.mp4 -af ebur128=peak=true -f null - 2>&1 | grep -A 14 "Summary" | grep -E "I:|Peak:"
