import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

export interface Image {
  data: Buffer;
  mimetype: string;
}

/** An announcement waiting for the admin to reply "send". */
export interface Draft {
  id: string;
  /** Announcement text without the header (the header is added when sending). */
  body: string;
  /** When set, "send" schedules it for this instant (ISO, UTC) instead of posting now. */
  postAt?: string;
  imagePath?: string;
  imageMime?: string;
  createdAt: string;
}

export interface ScheduledPost extends Draft {
  postAt: string;
  /** Admin chat to report back to when it goes out. */
  chatId: string;
}

export interface PostedAnnouncement {
  id: string;
  body: string;
  hasImage: boolean;
  postedAt: string;
  groupJid: string;
  groupName: string;
  /** Transport handle for the sent message, used by "unsend". */
  ref: unknown;
  deleted?: boolean;
}

export interface Target {
  jid: string;
  name: string;
}

interface State {
  version: 1;
  target?: Target;
  adminChats: string[];
  drafts: Record<string, Draft>;
  scheduled: ScheduledPost[];
  history: PostedAnnouncement[];
}

const HISTORY_LIMIT = 50;

/** Everything the bot remembers between restarts, kept in one JSON file. */
export class Store {
  private state: State;
  private readonly file: string;
  private readonly mediaDir: string;

  constructor(private readonly dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.file = path.join(dataDir, "state.json");
    this.mediaDir = path.join(dataDir, "media");
    this.state = fs.existsSync(this.file)
      ? (JSON.parse(fs.readFileSync(this.file, "utf8")) as State)
      : { version: 1, adminChats: [], drafts: {}, scheduled: [], history: [] };
  }

  private save(): void {
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2));
    fs.renameSync(tmp, this.file);
  }

  // --- target group -------------------------------------------------------

  get target(): Target | undefined {
    return this.state.target;
  }

  setTarget(target: Target): void {
    this.state.target = target;
    this.save();
  }

  // --- admin chats claimed with the passcode ------------------------------

  isClaimedAdmin(chatId: string): boolean {
    return this.state.adminChats.includes(chatId);
  }

  addAdminChat(chatId: string): void {
    if (!this.isClaimedAdmin(chatId)) {
      this.state.adminChats.push(chatId);
      this.save();
    }
  }

  // --- drafts -------------------------------------------------------------

  getDraft(chatId: string): Draft | undefined {
    return this.state.drafts[chatId];
  }

  setDraft(chatId: string, draft: Omit<Draft, "id" | "createdAt">): Draft {
    const old = this.state.drafts[chatId];
    const full: Draft = { ...draft, id: randomUUID().slice(0, 8), createdAt: new Date().toISOString() };
    this.state.drafts[chatId] = full;
    this.save();
    if (old?.imagePath && old.imagePath !== full.imagePath) this.releaseImage(old.imagePath);
    return full;
  }

  /** Removes the draft. Pass keepImage when the draft's image moves on (posted later or scheduled). */
  clearDraft(chatId: string, { keepImage = false } = {}): Draft | undefined {
    const draft = this.state.drafts[chatId];
    if (!draft) return undefined;
    delete this.state.drafts[chatId];
    this.save();
    if (draft.imagePath && !keepImage) this.releaseImage(draft.imagePath);
    return draft;
  }

  // --- schedule -----------------------------------------------------------

  get scheduled(): readonly ScheduledPost[] {
    return [...this.state.scheduled].sort((a, b) => a.postAt.localeCompare(b.postAt));
  }

  addScheduled(post: ScheduledPost): void {
    this.state.scheduled.push(post);
    this.save();
  }

  removeScheduled(id: string, { keepImage = false } = {}): ScheduledPost | undefined {
    const index = this.state.scheduled.findIndex((s) => s.id === id);
    if (index === -1) return undefined;
    const [post] = this.state.scheduled.splice(index, 1);
    this.save();
    if (post?.imagePath && !keepImage) this.releaseImage(post.imagePath);
    return post;
  }

  // --- history ------------------------------------------------------------

  get history(): readonly PostedAnnouncement[] {
    return this.state.history;
  }

  addHistory(entry: Omit<PostedAnnouncement, "id">): PostedAnnouncement {
    const full = { ...entry, id: randomUUID().slice(0, 8) };
    this.state.history.unshift(full);
    this.state.history.length = Math.min(this.state.history.length, HISTORY_LIMIT);
    this.save();
    return full;
  }

  markDeleted(id: string): void {
    const entry = this.state.history.find((h) => h.id === id);
    if (entry) {
      entry.deleted = true;
      this.save();
    }
  }

  // --- images -------------------------------------------------------------

  saveImage(image: Image): string {
    fs.mkdirSync(this.mediaDir, { recursive: true });
    const ext = image.mimetype.split("/")[1]?.replace("jpeg", "jpg") ?? "bin";
    const file = path.join(this.mediaDir, `${randomUUID()}.${ext}`);
    fs.writeFileSync(file, image.data);
    return file;
  }

  loadImage(imagePath: string, mimetype: string): Image | undefined {
    return fs.existsSync(imagePath) ? { data: fs.readFileSync(imagePath), mimetype } : undefined;
  }

  /** Deletes an image file once no draft or scheduled post uses it. */
  releaseImage(imagePath: string): void {
    const inUse =
      Object.values(this.state.drafts).some((d) => d.imagePath === imagePath) ||
      this.state.scheduled.some((s) => s.imagePath === imagePath);
    if (!inUse) fs.rmSync(imagePath, { force: true });
  }
}
