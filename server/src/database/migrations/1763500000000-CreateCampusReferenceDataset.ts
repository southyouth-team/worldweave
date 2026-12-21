import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 参考校园完整数据集表：真实参考校园数据不再保存在公开仓库，
 * 由后端只读接口按 dataset id 下发（例如 reference-campus-v2）。
 */
export class CreateCampusReferenceDataset1763500000000 implements MigrationInterface {
  name = 'CreateCampusReferenceDataset1763500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS campus_reference_dataset (
        id VARCHAR(128) PRIMARY KEY,
        version VARCHAR(128),
        checksum CHAR(64),
        payload JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT campus_reference_dataset_payload_object CHECK (jsonb_typeof(payload) = 'object')
      )
    `);
    await queryRunner.query(
      'CREATE INDEX IF NOT EXISTS idx_campus_reference_dataset_updated_at ON campus_reference_dataset(updated_at DESC)',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS idx_campus_reference_dataset_updated_at');
    await queryRunner.query('DROP TABLE IF EXISTS campus_reference_dataset');
  }
}
