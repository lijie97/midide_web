export interface ScoreFile {
  id: string;
  name: string;
  content: string;
  updatedAt: number;
}

/**
 * 乐谱持久化接口。当前为 localStorage 实现;
 * 接后端时提供一个基于 HTTP API 的实现即可,上层不感知。
 */
export interface ScoreStorage {
  list(): Promise<ScoreFile[]>;
  save(file: ScoreFile): Promise<void>;
  remove(id: string): Promise<void>;
}
