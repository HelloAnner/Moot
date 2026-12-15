import { dbQuery } from "../db/pool.js";
import type { VisualSpaceConfig, VisualSpaceMotif, VisualSpaceTokens } from "../types.js";

export const DEFAULT_SWAN_SONG_TOKENS: VisualSpaceTokens = {
  canvasBg: "#F7F9FC",
  dotColor: "#DCE3EE",
  dotGapPx: 22,
  surfaceBg: "rgba(255, 255, 255, 0.92)",
  surfaceRadiusPx: 22,
  surfaceShadow: "0 14px 40px -18px rgba(15, 23, 42, 0.10), 0 1px 2px rgba(15, 23, 42, 0.04)",
  accentPrimary: "#3B82F6",
  glowPalette: ["#3B82F6", "#8B5CF6", "#06B6D4", "#10B981"],
  density: "airy",
  typographyScale: "editorial",
};

export const DEFAULT_SWAN_SONG_MOTIFS: VisualSpaceMotif[] = [
  {
    id: "motif-editorial-sheet",
    name: "画廊无框纸面",
    tagline: "居中柔白宣纸 + 极细右侧浮动目录",
    bestFor: "超长 PRD、架构决策 RFC、接口契约与评审纪要",
    layoutHint: "无重边框、宽裕留白（max-w-3xl）、极细标题层次与沉浸图文灯箱",
    accent: "blue",
    previewKind: "editorial-sheet",
  },
  {
    id: "motif-floating-cards",
    name: "无重力悬浮卡群",
    tagline: "无灰框泳道，卡片依状态自然聚落悬浮",
    bestFor: "任务卡、上线门禁检查项、风险清单、缺陷池",
    layoutHint: "顶部分组轻标题 + 呼吸感网格悬浮卡 + 左上状态微光点",
    accent: "violet",
    previewKind: "floating-cards",
  },
  {
    id: "motif-metrics-band",
    name: "电影字幕指标带",
    tagline: "极简大号数字 + 细长进度光带 + 下方结构卡片",
    bestFor: "发版门禁总览、压测水位大盘、SLA 质量观测",
    layoutHint: "顶部 3-4 个极轻大字号 KPI + 1px 细光带进度条，严禁黑底仪表盘",
    accent: "emerald",
    previewKind: "metrics-band",
  },
  {
    id: "motif-pipeline-track",
    name: "光粒阶段轨道",
    tagline: "水平阶段节点 + 柔和连线与状态脉冲",
    bestFor: "发布流水线、多环境推进（DEV→STAGE→PROD）、审批链路",
    layoutHint: "浅白胶囊节点横向排布 + 细流光虚线连接 + 异常红灯轻提示",
    accent: "cyan",
    previewKind: "pipeline-track",
  },
  {
    id: "motif-dual-stream",
    name: "双栏清雅时序流",
    tagline: "左栏静谧事件流 + 右栏聚焦详情纸面",
    bestFor: "协作信箱、变更审计、外部告警流、PR 评审队列",
    layoutHint: "左 38% 轻列表无硬分割线 + 右 62% 柔白详述面",
    accent: "amber",
    previewKind: "dual-stream",
  },
];

export async function ensureVisualSpaceSeed(): Promise<VisualSpaceConfig> {
  const res = await dbQuery("SELECT * FROM visual_space_configs WHERE id = $1", [
    "swan_song_default",
  ]);
  if (res.rows.length > 0) {
    return mapRow(res.rows[0]);
  }
  const inserted = await dbQuery(
    `INSERT INTO visual_space_configs (id, name, description, is_active, tokens, motifs)
     VALUES ($1, $2, $3, TRUE, $4::jsonb, $5::jsonb)
     ON CONFLICT (id) DO NOTHING
     RETURNING *`,
    [
      "swan_song_default",
      "《天鹅挽歌》静谧悬浮美学",
      "澄净、轻盈、克制的近未来建筑感：柔白悬浮纸面、极细微点阵空间、低噪淡雅秩序与流光演进微动效。",
      JSON.stringify(DEFAULT_SWAN_SONG_TOKENS),
      JSON.stringify(DEFAULT_SWAN_SONG_MOTIFS),
    ]
  );
  if (inserted.rows.length > 0) return mapRow(inserted.rows[0]);
  return getActiveVisualSpaceConfig();
}

function mapRow(row: any): VisualSpaceConfig {
  return {
    id: row.id,
    name: row.name,
    description: row.description || "",
    isActive: Boolean(row.is_active),
    tokens: { ...DEFAULT_SWAN_SONG_TOKENS, ...(row.tokens || {}) },
    motifs: Array.isArray(row.motifs) && row.motifs.length > 0 ? row.motifs : DEFAULT_SWAN_SONG_MOTIFS,
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
  };
}

export async function getActiveVisualSpaceConfig(): Promise<VisualSpaceConfig> {
  const res = await dbQuery(
    "SELECT * FROM visual_space_configs ORDER BY is_active DESC, updated_at DESC LIMIT 1"
  );
  if (res.rows.length === 0) {
    return ensureVisualSpaceSeed();
  }
  return mapRow(res.rows[0]);
}

export async function updateVisualSpaceConfig(patch: {
  name?: string;
  description?: string;
  tokens?: Partial<VisualSpaceTokens>;
  motifs?: VisualSpaceMotif[];
}): Promise<VisualSpaceConfig> {
  const current = await getActiveVisualSpaceConfig();
  const nextTokens: VisualSpaceTokens = {
    ...current.tokens,
    ...(patch.tokens || {}),
  };
  const nextMotifs = Array.isArray(patch.motifs) && patch.motifs.length > 0 ? patch.motifs : current.motifs;
  const res = await dbQuery(
    `UPDATE visual_space_configs
     SET name = $2, description = $3, tokens = $4::jsonb, motifs = $5::jsonb, updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [
      current.id,
      patch.name?.trim() || current.name,
      patch.description?.trim() ?? current.description,
      JSON.stringify(nextTokens),
      JSON.stringify(nextMotifs),
    ]
  );
  return mapRow(res.rows[0]);
}
