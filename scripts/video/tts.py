"""ナレーションの原稿（narration.json）を VOICEVOX で読み上げ、手順ごとの WAV と長さ（durations.json）を作る。

話者は四国めたん（ノーマル、speaker 2）。VOICEVOX_SPEAKER で変えられる。
原稿は NARRATION で選ぶ（既定 narration.json＝登録者の操作説明）。
動画には「VOICEVOX:話者名」のクレジットが必要（タイトル・エンド画面に入れている）。
"""
import json, os, pathlib, urllib.parse, urllib.request, wave

DIR = pathlib.Path(__file__).resolve().parent
WORK = pathlib.Path(os.environ.get("VIDEO_WORK", DIR.parent.parent / ".video"))
URL = os.environ.get("VOICEVOX_URL", "http://127.0.0.1:50021")
SPEAKER = int(os.environ.get("VOICEVOX_SPEAKER", "2"))
NARRATION = os.environ.get("NARRATION", "narration.json")

(WORK / "voice").mkdir(parents=True, exist_ok=True)
durations = {}
for item in json.loads((DIR / NARRATION).read_text()):
    q = urllib.parse.urlencode({"text": item["text"], "speaker": SPEAKER})
    query = json.load(urllib.request.urlopen(urllib.request.Request(f"{URL}/audio_query?{q}", method="POST")))
    query.update(speedScale=1.05, prePhonemeLength=0.1, postPhonemeLength=0.3)
    req = urllib.request.Request(f"{URL}/synthesis?speaker={SPEAKER}", data=json.dumps(query).encode(), headers={"content-type": "application/json"})
    path = WORK / "voice" / f"{item['id']}.wav"
    path.write_bytes(urllib.request.urlopen(req).read())
    with wave.open(str(path)) as w:
        durations[item["id"]] = round(w.getnframes() / w.getframerate(), 2)
(WORK / "durations.json").write_text(json.dumps(durations, ensure_ascii=False))
print("  ナレーション", len(durations), "本・合計", round(sum(durations.values()), 1), "秒")
