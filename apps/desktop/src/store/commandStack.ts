/**
 * 命令模式（方案 3.2）：所有修改操作实现 execute / undo，
 * 并序列化为 JSON 记录至 WAL。
 */

export interface Command {
  type: string;
  /** 执行（forward）*/
  do: () => Promise<unknown>;
  /** 撤销 */
  undo: () => Promise<unknown>;
  /** 序列化到 WAL 的载荷 */
  payload: Record<string, unknown>;
  timestamp: number;
}

export interface CommandStackState {
  undoStack: Command[];
  redoStack: Command[];
  canUndo: boolean;
  canRedo: boolean;
}

/**
 * 命令栈 + WAL 持久化。
 * WAL 存于 localStorage（Phase 2 前期），未来替换为 Rust 侧文件日志。
 */
export class CommandStack {
  private undoStack: Command[] = [];
  private redoStack: Command[] = [];
  private walKey: string;
  private listeners = new Set<() => void>();

  constructor(docKey: string) {
    this.walKey = `pdfstudio.wal.${docKey}`;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private notify() {
    for (const fn of this.listeners) fn();
  }

  get state(): CommandStackState {
    return {
      undoStack: [...this.undoStack],
      redoStack: [...this.redoStack],
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
    };
  }

  async execute(cmd: Command): Promise<void> {
    await cmd.do();
    this.undoStack.push(cmd);
    this.redoStack = [];
    this.appendWal('do', cmd);
    this.notify();
  }

  async undo(): Promise<void> {
    const cmd = this.undoStack.pop();
    if (!cmd) return;
    await cmd.undo();
    this.redoStack.push(cmd);
    this.appendWal('undo', cmd);
    this.notify();
  }

  async redo(): Promise<void> {
    const cmd = this.redoStack.pop();
    if (!cmd) return;
    await cmd.do();
    this.undoStack.push(cmd);
    this.appendWal('redo', cmd);
    this.notify();
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
    this.notify();
  }

  /**
   * 导出当前生效的命令 payload（撤销的不导出），供原生引擎批量应用。
   * 格式: {"commands":[...]}
   */
  exportCommands(): string {
    const commands = this.undoStack
      .filter((c) => c.type === 'add_annotation')
      .map((c) => {
        const sub = String(c.payload.subtype ?? 'Highlight').toLowerCase();
        return { op: sub, ...c.payload };
      });
    return JSON.stringify({ commands });
  }

  /** 恢复：从 WAL 重放所有 do 记录（崩溃恢复用） */
  async replayFromWal(executeFn: (payload: Record<string, unknown>) => Promise<void>): Promise<number> {
    const entries = this.readWal();
    let count = 0;
    for (const entry of entries) {
      if (entry.action === 'do' || entry.action === 'redo') {
        await executeFn(entry.payload);
        count++;
      }
    }
    return count;
  }

  private appendWal(action: 'do' | 'undo' | 'redo', cmd: Command): void {
    try {
      const entries = this.readWal();
      entries.push({ action, payload: cmd.payload, timestamp: Date.now() });
      // WAL 上限 1000 条，防止无限增长
      const trimmed = entries.slice(-1000);
      localStorage.setItem(this.walKey, JSON.stringify(trimmed));
    } catch (e) {
      console.warn('[WAL] 写入失败', e);
    }
  }

  private readWal(): Array<{ action: string; payload: Record<string, unknown>; timestamp: number }> {
    try {
      const raw = localStorage.getItem(this.walKey);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }
}

/** 每个文档一个命令栈 */
const stacks = new Map<string, CommandStack>();
export function getCommandStack(docId: string): CommandStack {
  let s = stacks.get(docId);
  if (!s) {
    s = new CommandStack(docId);
    stacks.set(docId, s);
  }
  return s;
}
