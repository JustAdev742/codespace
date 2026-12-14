import { useState } from "react";
import { emptyProfile } from "../../sim/crew/memory";
import { resetSave, update, type Settings as S } from "../lib/store";
import { useSave } from "../lib/useSave";
import { audio } from "../lib/audio";
import { Dialog, Key } from "../ui/common";
import { DifficultyPicker } from "./Campaign";

export function Settings({ onBack }: { onBack: () => void }) {
  const save = useSave();
  const s = save.settings;
  const [confirm, setConfirm] = useState<null | "reset" | "memory">(null);
  const set = (patch: Partial<S>) => {
    update((d) => Object.assign(d.settings, patch));
    audio.configure({ ...s, ...patch });
  };
  const slider = (key: "master" | "sfx" | "ambience" | "music", label: string) => (
    <div className="field">
      <label htmlFor={`s-${key}`}>{label}</label>
      <input id={`s-${key}`} type="range" min={0} max={1} step={0.05} value={s[key]} onChange={(e) => set({ [key]: Number(e.target.value) } as Partial<S>)} />
    </div>
  );
  return (
    <main className="screen">
      <div className="screen-inner">
        <Key className="back" variant="ghost" onClick={onBack}>
          ← Back
        </Key>
        <h1 className="title">Settings</h1>
        <div className="form-grid" style={{ marginTop: 18 }}>
          <div className="field">
            <label htmlFor="s-name">Operator name</label>
            <input
              id="s-name"
              type="text"
              maxLength={24}
              value={save.profile.name}
              onChange={(e) => update((d) => void (d.profile.name = e.target.value.slice(0, 24) || "Night Operator"))}
            />
          </div>
          <div className="field">
            <span className="label" style={{ fontSize: 15, color: "var(--text)" }}>
              Difficulty
            </span>
            <DifficultyPicker />
          </div>
          {slider("master", "Master volume")}
          {slider("sfx", "Effects")}
          {slider("ambience", "Ambience")}
          {slider("music", "Music")}
          <div className="field">
            <span />
            <label className="switch">
              <input type="checkbox" checked={s.muted} onChange={(e) => set({ muted: e.target.checked })} /> Mute everything
            </label>
          </div>
          <div className="field">
            <label htmlFor="s-fps">CCTV frame rate</label>
            <select id="s-fps" value={s.feedFps} onChange={(e) => set({ feedFps: Number(e.target.value) })}>
              <option value={8}>8 fps (battery saver)</option>
              <option value={15}>15 fps (recommended)</option>
              <option value={24}>24 fps</option>
              <option value={30}>30 fps</option>
            </select>
          </div>
          <div className="field">
            <span />
            <label className="switch">
              <input type="checkbox" checked={s.crt} onChange={(e) => set({ crt: e.target.checked })} /> CRT scanlines and picture noise
            </label>
          </div>
          <div className="field">
            <span className="label" style={{ fontSize: 15, color: "var(--text)" }}>
              Picture quality
            </span>
            <div>
              <label className="switch">
                <input type="checkbox" checked={s.postfx} onChange={(e) => set({ postfx: e.target.checked })} /> High detail
              </label>
              <p className="dim" style={{ margin: "4px 0 0", fontSize: 13, maxWidth: "56ch" }}>
                Soft shadows, floor reflections, rain and fine detail on the CCTV feeds. Turn it off on a slow or battery-powered device for a plainer,
                faster picture.
              </p>
            </div>
          </div>
          <div className="field">
            <span />
            <label className="switch">
              <input type="checkbox" checked={s.reducedMotion} onChange={(e) => set({ reducedMotion: e.target.checked })} /> Reduce motion (no flashing or
              switching static)
            </label>
          </div>
          <div className="field">
            <span />
            <label className="switch">
              <input type="checkbox" checked={s.hints} onChange={(e) => set({ hints: e.target.checked })} /> Training hints on the first night
            </label>
          </div>
          <div className="field">
            <span className="label" style={{ fontSize: 15, color: "var(--text)" }}>
              Save data
            </span>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <Key onClick={() => setConfirm("memory")}>Make the crews forget me</Key>
              <Key variant="danger" onClick={() => setConfirm("reset")}>
                Reset all progress
              </Key>
            </div>
          </div>
        </div>
      </div>
      {confirm && (
        <Dialog title={confirm === "reset" ? "Reset all progress?" : "Wipe the crews' notes?"} onClose={() => setConfirm(null)}>
          <p>
            {confirm === "reset"
              ? "Your level, campaign progress, equipment, Endless Night record and the crews' memory of you will be erased. Settings are kept."
              : "The crews forget the habits they have learned from your shifts. Your progress is kept."}
          </p>
          <div className="actions">
            <Key
              variant="danger"
              onClick={() => {
                if (confirm === "reset") {
                  const keep = save.settings;
                  resetSave();
                  update((d) => void (d.settings = keep));
                } else update((d) => void (d.memory = emptyProfile()));
                setConfirm(null);
              }}
            >
              {confirm === "reset" ? "Erase" : "Wipe notes"}
            </Key>
            <Key variant="ghost" onClick={() => setConfirm(null)}>
              Cancel
            </Key>
          </div>
        </Dialog>
      )}
    </main>
  );
}
