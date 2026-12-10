"""タイトル画面・録画・エンド画面をつなげ、ナレーションを手順の開始時刻に置いて MP4 にする（make-video.sh から呼ぶ）。

使い方: python3 compose.py 出力先.mp4
"""
import json, os, pathlib, subprocess, sys
S = os.environ.get("VIDEO_WORK", str(pathlib.Path(__file__).resolve().parent.parent.parent / ".video"))
OUT = sys.argv[1]
d = json.load(open(f"{S}/marks.json")); dur = json.load(open(f"{S}/durations.json"))
TITLE = round(dur["title"] + 1.5, 2)
def run(args):
    r = subprocess.run(["ffmpeg", "-v", "error", "-y", *args], capture_output=True, text=True)
    if r.returncode: print(r.stderr); sys.exit(1)

# 1) タイトル画面（cards.mjs で作った画像）
run(["-loop", "1", "-i", f"{S}/title.png", "-t", str(TITLE), "-r", "30", "-vf", "format=yuv420p", "-c:v", "libx264", f"{S}/title.mp4"])
# 2) 録画を 1920x1080・30fps に
run(["-i", d["video"], "-vf", "scale=1920:1080:flags=lanczos,fps=30", "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", "-an", f"{S}/rec.mp4"])
# 3) タイトル・録画・エンド画面をつなげる（クレジットはタイトルとエンド画面に入れる）
run(["-loop", "1", "-i", f"{S}/end.png", "-t", "5", "-r", "30", "-vf", "format=yuv420p", "-c:v", "libx264", f"{S}/end.mp4"])
run(["-i", f"{S}/title.mp4", "-i", f"{S}/rec.mp4", "-i", f"{S}/end.mp4", "-filter_complex", "[0:v][1:v][2:v]concat=n=3:v=1:a=0[out]", "-map", "[out]", "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", f"{S}/video.mp4"])
total = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f"{S}/video.mp4"], capture_output=True, text=True).stdout)
# 4) ナレーションを手順の開始時刻に置く
clips = [("title", 0.6)] + [(m["id"], TITLE + m["t"] + 0.3) for m in d["marks"]]
inputs, filt = [], []
for i, (cid, t) in enumerate(clips):
    inputs += ["-i", f"{S}/voice/{cid}.wav"]
    ms = int(t * 1000)
    filt.append(f"[{i}:a]aresample=48000,adelay={ms}|{ms}[a{i}]")
filt.append("".join(f"[a{i}]" for i in range(len(clips))) + f"amix=inputs={len(clips)}:normalize=0,apad,atrim=0:{total}[aout]")
run([*inputs, "-filter_complex", ";".join(filt), "-map", "[aout]", "-c:a", "pcm_s16le", f"{S}/narration.wav"])
# 5) 合成
run(["-i", f"{S}/video.mp4", "-i", f"{S}/narration.wav", "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", OUT])
print("title", TITLE, "total", round(total, 1))
for cid, t in clips:
    print(f"  {cid:9s} {t:6.1f}s - {t + dur[cid]:6.1f}s")
