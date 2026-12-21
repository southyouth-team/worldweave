import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';

export const CAMPUS_REFERENCE_V2_DATASET_ID = 'reference-campus-v2';

export interface CampusReferenceDatasetResult {
  id: string;
  dataset: unknown | null;
  version: string | null;
  checksum: string | null;
  updatedAt: string | null;
}

interface CampusReferenceDatasetRow {
  id?: string;
  version?: string | null;
  checksum?: string | null;
  payload?: unknown;
  updated_at?: Date | string | null;
}

function toIsoString(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

@Injectable()
export class CampusReferenceService {
  private readonly logger = new Logger(CampusReferenceService.name);

  constructor(private readonly dataSource: DataSource) {}

  /**
   * 公开读取参考校园 v2 完整 dataset。
   * 表中没有对应行时返回 dataset: null，由前端回退到仓库内置最小示例数据。
   */
  async loadV2(): Promise<CampusReferenceDatasetResult> {
    try {
      const rows = await this.dataSource.query(
        `SELECT id, version, checksum, payload, updated_at
           FROM campus_reference_dataset
          WHERE id = $1
          LIMIT 1`,
        [CAMPUS_REFERENCE_V2_DATASET_ID],
      );
      const row: CampusReferenceDatasetRow | null = Array.isArray(rows) ? (rows[0] as CampusReferenceDatasetRow | undefined) || null : null;
      if (!row || row.payload === null || row.payload === undefined) {
        return {
          id: CAMPUS_REFERENCE_V2_DATASET_ID,
          dataset: null,
          version: null,
          checksum: null,
          updatedAt: null,
        };
      }
      return {
        id: row.id || CAMPUS_REFERENCE_V2_DATASET_ID,
        dataset: row.payload,
        version: row.version || null,
        checksum: row.checksum || null,
        updatedAt: toIsoString(row.updated_at),
      };
    } catch (error: any) {
      this.logger.error('读取参考校园数据失败：' + (error?.message || error));
      throw error;
    }
  }
}
