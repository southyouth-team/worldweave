import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 每个登录用户自己的 AI 凭证（文本/视觉模型与可选图像生成模型）。
 * API Key 只保存 AES-256-GCM 密文；每组必须是完整的三元组或全部为空。
 */
export class CreateUserAiSettings1764000000000 implements MigrationInterface {
  name = 'CreateUserAiSettings1764000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS user_ai_settings (
        user_id UUID PRIMARY KEY REFERENCES app_user(id) ON DELETE CASCADE,
        vision_api_key_encrypted TEXT,
        vision_base_url VARCHAR(500),
        vision_model VARCHAR(200),
        image_api_key_encrypted TEXT,
        image_base_url VARCHAR(500),
        image_model VARCHAR(200),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT ck_user_ai_settings_vision_complete CHECK (
          (vision_api_key_encrypted IS NULL AND vision_base_url IS NULL AND vision_model IS NULL)
          OR (vision_api_key_encrypted IS NOT NULL AND vision_base_url IS NOT NULL AND vision_model IS NOT NULL)
        ),
        CONSTRAINT ck_user_ai_settings_image_complete CHECK (
          (image_api_key_encrypted IS NULL AND image_base_url IS NULL AND image_model IS NULL)
          OR (image_api_key_encrypted IS NOT NULL AND image_base_url IS NOT NULL AND image_model IS NOT NULL)
        )
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS user_ai_settings');
  }
}
