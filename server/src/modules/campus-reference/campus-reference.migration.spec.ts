import { CreateCampusReferenceDataset1763500000000 } from '../../database/migrations/1763500000000-CreateCampusReferenceDataset';

describe('CreateCampusReferenceDataset migration', () => {
  it('创建 campus_reference_dataset 表及 id/payload/version/checksum/updated_at 字段', async () => {
    const query = jest.fn().mockResolvedValue(undefined);
    const migration = new CreateCampusReferenceDataset1763500000000();

    await migration.up({ query } as any);

    const statements = query.mock.calls.map(call => String(call[0]));
    const combined = statements.join('\n');
    expect(combined).toContain('CREATE TABLE IF NOT EXISTS campus_reference_dataset');
    expect(combined).toContain('id VARCHAR(128) PRIMARY KEY');
    expect(combined).toContain('payload JSONB NOT NULL');
    expect(combined).toContain('updated_at TIMESTAMPTZ NOT NULL DEFAULT now()');
    expect(combined).toContain('version VARCHAR(128)');
    expect(combined).toContain('checksum CHAR(64)');
    expect(combined).toContain('idx_campus_reference_dataset_updated_at');
  });

  it('down 删除索引与表', async () => {
    const query = jest.fn().mockResolvedValue(undefined);
    const migration = new CreateCampusReferenceDataset1763500000000();

    await migration.down({ query } as any);

    const statements = query.mock.calls.map(call => String(call[0])).join('\n');
    expect(statements).toContain('DROP INDEX IF EXISTS idx_campus_reference_dataset_updated_at');
    expect(statements).toContain('DROP TABLE IF EXISTS campus_reference_dataset');
  });
});
