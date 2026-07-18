import * as SQLite from 'expo-sqlite';
import type { SQLiteDatabase } from 'expo-sqlite';
import type { PatternProject } from '@/types/pattern';
import {
  PROJECT_SCHEMA_VERSION,
  ProjectConflictError,
  ProjectNotFoundError,
  ProjectStorageError,
  type CreateProjectInput,
  type ProjectRepository,
  type UpdateProjectChanges,
} from './project-repository';
import {
  applyProjectChanges,
  createProjectRecord,
  sortProjectsByUpdatedAt,
  type ProjectRecordDependencies,
} from './project-record';

/** Native 端 SQLite 数据库文件名。 */
export const SQLITE_DATABASE_NAME = 'beadnav.db';

type ProjectRow = {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
  image_uri: string | null;
  image_width: number | null;
  image_height: number | null;
  image_storage_key: string | null;
  image_original_file_name: string | null;
  image_mime_type: string | null;
  image_file_size: number | null;
  image_imported_at: string | null;
  image_source: 'library' | 'camera' | null;
  grid_calibration: string | null;
  rows: number | null;
  columns: number | null;
  board_rows: number;
  board_columns: number;
  current_board_row: number;
  current_board_column: number;
  schema_version: number;
};

/**
 * Android/iOS 的真实项目持久化实现。
 * 迁移使用 PRAGMA user_version，并在独占事务中执行；用户输入始终走参数绑定。
 */
export class SQLiteProjectRepository implements ProjectRepository {
  private databasePromise: Promise<SQLiteDatabase> | null = null;
  private initializationPromise: Promise<void> | null = null;

  constructor(private readonly dependencies: ProjectRecordDependencies = {}) {}

  async initialize(): Promise<void> {
    this.initializationPromise ??= this.initializeDatabase();
    return this.initializationPromise;
  }

  async createProject(input: CreateProjectInput): Promise<PatternProject> {
    await this.initialize();
    const project = createProjectRecord(input, this.dependencies);
    const database = await this.getDatabase();
    try {
      await database.runAsync(
        `INSERT INTO projects (
          id, name, created_at, updated_at, image_uri, image_width, image_height,
          image_storage_key, image_original_file_name, image_mime_type, image_file_size, image_imported_at, image_source,
          rows, columns, board_rows, board_columns, current_board_row, current_board_column, schema_version, grid_calibration
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        project.id,
        project.name,
        project.createdAt,
        project.updatedAt,
        null,
        project.image?.width ?? null,
        project.image?.height ?? null,
        project.image?.storageKey ?? null,
        project.image?.originalFileName ?? null,
        project.image?.mimeType ?? null,
        project.image?.fileSize ?? null,
        project.image?.importedAt ?? null,
        project.image?.source ?? null,
        project.rows,
        project.columns,
        project.boardRows,
        project.boardColumns,
        project.currentBoard.row,
        project.currentBoard.column,
        project.schemaVersion,
        project.gridCalibration ? JSON.stringify(project.gridCalibration) : null,
      );
    } catch (error) {
      if (isConstraintError(error)) throw new ProjectConflictError(project.id);
      throw new ProjectStorageError('无法创建本地项目。', { cause: error });
    }
    return project;
  }

  async getProjectById(id: string): Promise<PatternProject | null> {
    await this.initialize();
    const database = await this.getDatabase();
    try {
      const row = await database.getFirstAsync<ProjectRow>('SELECT * FROM projects WHERE id = ?', id);
      return row ? mapRowToProject(row) : null;
    } catch (error) {
      throw new ProjectStorageError('无法读取本地项目。', { cause: error });
    }
  }

  async listProjects(): Promise<PatternProject[]> {
    await this.initialize();
    const database = await this.getDatabase();
    try {
      const rows = await database.getAllAsync<ProjectRow>('SELECT * FROM projects ORDER BY updated_at DESC');
      return sortProjectsByUpdatedAt(rows.map(mapRowToProject));
    } catch (error) {
      throw new ProjectStorageError('无法读取本地项目列表。', { cause: error });
    }
  }

  async updateProject(id: string, changes: UpdateProjectChanges): Promise<PatternProject> {
    const existing = await this.getProjectById(id);
    if (!existing) throw new ProjectNotFoundError(id);
    const project = applyProjectChanges(existing, changes, this.dependencies.now);
    const database = await this.getDatabase();
    try {
      await database.runAsync(
        `UPDATE projects SET
          name = ?, updated_at = ?, image_uri = ?, image_width = ?, image_height = ?,
          image_storage_key = ?, image_original_file_name = ?, image_mime_type = ?, image_file_size = ?, image_imported_at = ?, image_source = ?,
          rows = ?, columns = ?, board_rows = ?, board_columns = ?,
          current_board_row = ?, current_board_column = ?, grid_calibration = ?
        WHERE id = ?`,
        project.name,
        project.updatedAt,
        null,
        project.image?.width ?? null,
        project.image?.height ?? null,
        project.image?.storageKey ?? null,
        project.image?.originalFileName ?? null,
        project.image?.mimeType ?? null,
        project.image?.fileSize ?? null,
        project.image?.importedAt ?? null,
        project.image?.source ?? null,
        project.rows,
        project.columns,
        project.boardRows,
        project.boardColumns,
        project.currentBoard.row,
        project.currentBoard.column,
        project.gridCalibration ? JSON.stringify(project.gridCalibration) : null,
        id,
      );
      return project;
    } catch (error) {
      throw new ProjectStorageError('无法更新本地项目。', { cause: error });
    }
  }

  async renameProject(id: string, name: string): Promise<PatternProject> {
    return this.updateProject(id, { name });
  }

  async deleteProject(id: string): Promise<boolean> {
    await this.initialize();
    const database = await this.getDatabase();
    try {
      const result = await database.runAsync('DELETE FROM projects WHERE id = ?', id);
      return result.changes > 0;
    } catch (error) {
      throw new ProjectStorageError('无法删除本地项目。', { cause: error });
    }
  }

  private async getDatabase(): Promise<SQLiteDatabase> {
    this.databasePromise ??= SQLite.openDatabaseAsync(SQLITE_DATABASE_NAME);
    return this.databasePromise;
  }

  private async initializeDatabase(): Promise<void> {
    try {
      const database = await this.getDatabase();
      await database.withExclusiveTransactionAsync(async (transaction) => {
        const version = await transaction.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
        const currentVersion = version?.user_version ?? 0;
        if (currentVersion > PROJECT_SCHEMA_VERSION) {
          throw new ProjectStorageError('本地数据库版本高于当前应用，已停止写入以保护数据。');
        }
        if (currentVersion < 1) {
          await transaction.execAsync(`
            CREATE TABLE IF NOT EXISTS projects (
              id TEXT PRIMARY KEY NOT NULL,
              name TEXT NOT NULL,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL,
              image_uri TEXT,
              image_width INTEGER,
              image_height INTEGER,
              rows INTEGER,
              columns INTEGER,
              board_rows INTEGER NOT NULL,
              board_columns INTEGER NOT NULL,
              current_board_row INTEGER NOT NULL,
              current_board_column INTEGER NOT NULL,
              schema_version INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_projects_updated_at ON projects(updated_at DESC);
            PRAGMA user_version = 1;
          `);
        }
        if (currentVersion < 2) {
          await transaction.execAsync(`
            ALTER TABLE projects ADD COLUMN image_storage_key TEXT;
            ALTER TABLE projects ADD COLUMN image_original_file_name TEXT;
            ALTER TABLE projects ADD COLUMN image_mime_type TEXT;
            ALTER TABLE projects ADD COLUMN image_file_size INTEGER;
            ALTER TABLE projects ADD COLUMN image_imported_at TEXT;
            ALTER TABLE projects ADD COLUMN image_source TEXT;
            PRAGMA user_version = 2;
          `);
        }
        if (currentVersion < 3) await transaction.execAsync('ALTER TABLE projects ADD COLUMN grid_calibration TEXT; PRAGMA user_version = 3;');
      });
    } catch (error) {
      if (error instanceof ProjectStorageError) throw error;
      throw new ProjectStorageError('本地数据库初始化失败。项目数据没有被自动删除。', { cause: error });
    }
  }
}

function mapRowToProject(row: ProjectRow): PatternProject {
  return {
    id: row.id,
    name: row.name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    schemaVersion: row.schema_version,
    image: row.image_storage_key && row.image_original_file_name && row.image_mime_type &&
      row.image_file_size !== null && row.image_width !== null && row.image_height !== null &&
      row.image_imported_at && row.image_source
      ? {
          storageKey: row.image_storage_key,
          originalFileName: row.image_original_file_name,
          mimeType: row.image_mime_type,
          fileSize: row.image_file_size,
          width: row.image_width,
          height: row.image_height,
          importedAt: row.image_imported_at,
          source: row.image_source,
        }
      : null,
    rows: row.rows,
    columns: row.columns,
    gridCalibration: parseCalibration(row.grid_calibration),
    boardRows: row.board_rows,
    boardColumns: row.board_columns,
    currentBoard: { row: row.current_board_row, column: row.current_board_column },
    palette: [],
    cells: [],
    completionProgress: { completedCells: 0, totalCells: 0 },
  };
}

function parseCalibration(raw: string | null): PatternProject['gridCalibration'] {
  if (!raw) return null;
  try { const value = JSON.parse(raw) as PatternProject['gridCalibration']; return value && value.version === 1 ? value : null; } catch { return null; }
}

function isConstraintError(error: unknown): boolean {
  return error instanceof Error && /constraint|unique/i.test(error.message);
}
