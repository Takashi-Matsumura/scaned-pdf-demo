"""タイトル画面（など最初の画面）・録画・エンド画面をつなげ、ナレーションを手順の開始時刻に置いて MP4 にする（make-video.sh から呼ぶ）。

使い方: python3 compose.py 出力先.mp4

- 最初に出す画面は intro.json（cards.mjs が作る。[{"image": "title.png", "id": "title"}, ...]）。無ければタイトル画面だけ
- 録画の待ち時間（marks.json の cuts）は切り取り、ナレーションの位置もその分前に寄せる
- chapters.json（cards.mjs が作る。[{"before": 手順のid, "image": ..., "seconds": 4}]）があれば、その手順の直前に区切りの画面を差し込む（無音）
"""
import json, os, pathlib, subprocess, sys
S = os.environ.get("VIDEO_WORK", str(pathlib.Path(__file__).resolve().parent.parent.parent / ".video"))
OUT = sys.argv[1]
d = json.load(open(f"{S}/marks.json")); dur = json.load(open(f"{S}/durations.json"))
intro_path = pathlib.Path(S) / "intro.json"
intro = json.loads(intro_path.read_text()) if intro_path.exists() else [{"image": "title.png", "id": "title"}]
cuts = d.get("cuts", [])
chapters_path = pathlib.Path(S) / "chapters.json"
chapters = json.loads(chapters_path.read_text()) if chapters_path.exists() else []
def run(args):
    r = subprocess.run(["ffmpeg", "-v", "error", "-y", *args], capture_output=True, text=True)
    if r.returncode: print(r.stderr); sys.exit(1)

# 1) 最初の画面（cards.mjs で作った画像）。それぞれナレーションの長さ＋1.5 秒
parts, clips, offset = [], [], 0.0
for i, card in enumerate(intro):
    length = round(dur[card["id"]] + 1.5, 2)
    run(["-loop", "1", "-i", f"{S}/{card['image']}", "-t", str(length), "-r", "30", "-vf", "format=yuv420p", "-c:v", "libx264", f"{S}/intro{i}.mp4"])
    parts.append(f"{S}/intro{i}.mp4")
    clips.append((card["id"], offset + 0.6))
    offset += length
INTRO = offset
# 2) 録画を 1920x1080・30fps にし、待ち時間を切り取る
keep, last = [], 0.0
for c in cuts:
    keep.append((last, c["from"])); last = c["to"]
keep.append((last, None))
# 録画は可変フレームレートなので、残す区間ごとに trim して 30fps にそろえてからつなげる
segs = []
for i, (a, b) in enumerate(keep):
    end = f":end={b:.3f}" if b is not None else ""
    segs.append(f"[0:v]trim=start={a:.3f}{end},setpts=PTS-STARTPTS,fps=30,scale=1920:1080:flags=lanczos[s{i}]")
segs.append("".join(f"[s{i}]" for i in range(len(keep))) + f"concat=n={len(keep)}:v=1:a=0[rec]")
run(["-i", d["video"], "-filter_complex", ";".join(segs), "-map", "[rec]", "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", "-an", f"{S}/rec.mp4"])
def shifted(t):
    """録画の時刻を、切り取った後の時刻に直す"""
    return t - sum(min(c["to"], t) - c["from"] for c in cuts if c["from"] < t)
# 3) 最初の画面・録画・エンド画面をつなげる（クレジットはタイトルとエンド画面に入れる）
run(["-loop", "1", "-i", f"{S}/end.png", "-t", "5", "-r", "30", "-vf", "format=yuv420p", "-c:v", "libx264", f"{S}/end.mp4"])
# 区切りの画面の位置（切り取り後の録画の時刻）で録画を分け、間に差し込む
mark_t = {m["id"]: m["t"] for m in d["marks"]}
points = sorted((round(shifted(mark_t[c["before"]]), 3), i, c) for i, c in enumerate(chapters))
last = 0.0
for k, (pt, i, c) in enumerate(points):
    run(["-loop", "1", "-i", f"{S}/{c['image']}", "-t", str(c["seconds"]), "-r", "30", "-vf", "format=yuv420p", "-c:v", "libx264", f"{S}/chapter{i}.mp4"])
    if pt > last + 0.05:
        run(["-i", f"{S}/rec.mp4", "-vf", f"trim=start={last}:end={pt},setpts=PTS-STARTPTS", "-r", "30", "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", f"{S}/recpart{k}.mp4"])
        parts.append(f"{S}/recpart{k}.mp4")
    parts.append(f"{S}/chapter{i}.mp4")
    last = pt
if points:
    run(["-i", f"{S}/rec.mp4", "-vf", f"trim=start={last},setpts=PTS-STARTPTS", "-r", "30", "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", f"{S}/recpart-last.mp4"])
    parts.append(f"{S}/recpart-last.mp4")
else:
    parts.append(f"{S}/rec.mp4")
def inserted(t):
    """録画の時刻（切り取り後）より前に差し込んだ区切りの画面の長さ"""
    return sum(c["seconds"] for pt, _, c in points if pt <= t + 0.001)
parts += [f"{S}/end.mp4"]
inputs = [x for p in parts for x in ("-i", p)]
run([*inputs, "-filter_complex", "".join(f"[{i}:v]" for i in range(len(parts))) + f"concat=n={len(parts)}:v=1:a=0[out]", "-map", "[out]", "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", f"{S}/video.mp4"])
total = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f"{S}/video.mp4"], capture_output=True, text=True).stdout)
# 4) ナレーションを手順の開始時刻に置く
clips += [(m["id"], INTRO + shifted(m["t"]) + inserted(shifted(m["t"])) + 0.3) for m in d["marks"]]
inputs, filt = [], []
for i, (cid, t) in enumerate(clips):
    inputs += ["-i", f"{S}/voice/{cid}.wav"]
    ms = int(t * 1000)
    filt.append(f"[{i}:a]aresample=48000,adelay={ms}|{ms}[a{i}]")
filt.append("".join(f"[a{i}]" for i in range(len(clips))) + f"amix=inputs={len(clips)}:normalize=0,apad,atrim=0:{total}[aout]")
run([*inputs, "-filter_complex", ";".join(filt), "-map", "[aout]", "-c:a", "pcm_s16le", f"{S}/narration.wav"])
# 5) 合成
run(["-i", f"{S}/video.mp4", "-i", f"{S}/narration.wav", "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", OUT])
print("intro", round(INTRO, 2), "cut", round(sum(c["to"] - c["from"] for c in cuts), 1), "total", round(total, 1))
for cid, t in clips:
    print(f"  {cid:14s} {t:6.1f}s - {t + dur[cid]:6.1f}s")
