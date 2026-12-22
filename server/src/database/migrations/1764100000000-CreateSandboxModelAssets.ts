import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 全局共享「沙盒模型资产库」：
 * - 一份资产 = 一个不可变、按内容哈希寻址的完整模型定义（recipe/procedural/serialized/glb）；
 * - 相同内容通过 content_hash 唯一约束去重，场景实例通过 assetId/hash 引用；
 * - 已发布快照冻结所需资产清单，资产不可变保证历史版本可复现。
 */
export class CreateSandboxModelAssets1764100000000 implements MigrationInterface {
  name = 'CreateSandboxModelAssets1764100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS sandbox_model_asset (
        asset_id VARCHAR(96) PRIMARY KEY,
        asset_type VARCHAR(24) NOT NULL,
        schema_version INTEGER NOT NULL DEFAULT 1,
        version INTEGER NOT NULL DEFAULT 1,
        content_hash CHAR(64) NOT NULL,
        byte_size INTEGER NOT NULL DEFAULT 0,
        payload JSONB NOT NULL,
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT ck_sandbox_model_asset_type CHECK (asset_type IN ('recipe','procedural','serialized','glb')),
        CONSTRAINT ck_sandbox_model_asset_payload_object CHECK (jsonb_typeof(payload) = 'object'),
        CONSTRAINT ck_sandbox_model_asset_metadata_object CHECK (jsonb_typeof(metadata) = 'object'),
        CONSTRAINT ck_sandbox_model_asset_hash CHECK (content_hash ~ '^[0-9a-f]{64}$'),
        CONSTRAINT ck_sandbox_model_asset_version CHECK (version >= 1)
      )
    `);
    await queryRunner.query(
      'CREATE UNIQUE INDEX IF NOT EXISTS uq_sandbox_model_asset_content_hash ON sandbox_model_asset(content_hash)',
    );
    await queryRunner.query(
      'CREATE INDEX IF NOT EXISTS idx_sandbox_model_asset_type_created ON sandbox_model_asset(asset_type, created_at ASC)',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS idx_sandbox_model_asset_type_created');
    await queryRunner.query('DROP INDEX IF EXISTS uq_sandbox_model_asset_content_hash');
    await queryRunner.query('DROP TABLE IF EXISTS sandbox_model_asset');
  }
}
