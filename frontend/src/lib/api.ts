// ── API client ────────────────────────────────────────────────────────────
// All backend calls go through here.
// Base URL: Vite proxy rewrites /api/* → backend:8000/*
// Never use fetch() directly in components — always use this module.

import type {
  Profile, ProfileCreate, ProfileUpdate,
  Broker, Instrument, InstrumentCreate,
  TradeOpen, TradeClose, TradePartialClose, TradeUpdate, TradeListItem, TradeOut,
  PostTradeReviewIn,
  Strategy, StrategyCreate, StrategyUpdate,
  WinRateStats,
  TradingStyle,
  GoalOut, GoalCreate, GoalUpdate, GoalProgressItem, GoalHistoryItem, GoalOverrideCreate, GoalOverrideOut,
  MAModule, MAIndicator, MAIndicatorConfig, MAIndicatorConfigOut, MAIndicatorUpdate, MAIndicatorCreate,
  MASessionCreate, MASessionOut, MASessionListItem, MAStalenessItem, MATradeConclusion, MATimeframeLink,
  MASessionUpdate, MALinkedTrades, MAEvaluationStats,
  MarketVIOut, AggregatedMarketVIOut, PairsVIOut, WatchlistOut, WatchlistMetaOut, LivePricesResponse,
  EmaSetupsOut,
  VolatilitySettingsOut, NotificationSettingsOut,
  RiskBudgetOut, RiskAdvisorOut, RiskSettingsOut, PairVIOut,
  AutomationSettingsOut, AutomationSettingsUpdateIn, ConnectionTestOut, KrakenOrderOut, OpenTradeIn,
  PerformanceReport, AnalyticsSettingsOut, AnalyticsSettingsUpdateIn, StrengthsReport,
  AIKeysStatusOut, AIKeysUpdateIn, AIGenerateOut,
  RitualSettings, PinnedPair, PinnedPairCreate, RitualStep, RitualSession,
  SmartWLResult, WeeklyScore, StepLog,
  SpotTradeOut, SpotTradeCreate, SpotTradeUpdate, SpotTradeClose,
  DepositOut, DepositCreate, DepositUpdate,
  PortfolioOut, InvestmentSettingsOut,
  SpotWatchlistOut, SpotWatchlistMetaOut, SpotVolatilitySettingsOut, SpotRunResponse,
} from '../types/api'

const BASE = '/api'

/** Structured API error that preserves the full detail payload from FastAPI. */
export class ApiDetailError extends Error {
  readonly payload: Record<string, unknown>
  constructor(message: string, payload: Record<string, unknown> = {}) {
    super(message)
    this.name = 'ApiDetailError'
    this.payload = payload
  }
}

async function request<T>(
  path: string,
  options?: RequestInit,
): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { 'Content-Type': 'application/json', ...options?.headers },
    ...options,
  })
  if (!res.ok) {
    const body = await res.json().catch(() => ({ detail: res.statusText }))
    // FastAPI 422 returns detail as an array of validation error objects.
    // Flatten them into a human-readable string.
    let detail: string
    if (Array.isArray(body?.detail)) {
      detail = (body.detail as Array<{ loc?: string[]; msg?: string }>)
        .map((e) => {
          const field = e.loc?.slice(1).join('.') ?? ''
          return field ? `${field}: ${e.msg}` : (e.msg ?? JSON.stringify(e))
        })
        .join(' · ')
    } else if (body?.detail && typeof body.detail === 'object') {
      // Risk Guard and similar return detail as a dict with a nested "detail" string.
      // Preserve the full payload so callers can inspect code/force_allowed/etc.
      const payload = body.detail as Record<string, unknown>
      detail = (payload.detail as string | undefined) ?? JSON.stringify(payload)
      throw new ApiDetailError(detail, payload)
    } else {
      detail = body?.detail ?? `HTTP ${res.status}`
    }
    throw new Error(detail)
  }
  if (res.status === 204) return undefined as T
  return res.json() as Promise<T>
}

// ── Profiles ──────────────────────────────────────────────────────────────

export const profilesApi = {
  list: (): Promise<Profile[]> =>
    request('/profiles'),

  get: (id: number): Promise<Profile> =>
    request(`/profiles/${id}`),

  create: (data: ProfileCreate): Promise<Profile> =>
    request('/profiles', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  update: (id: number, data: ProfileUpdate): Promise<Profile> =>
    request(`/profiles/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  delete: (id: number): Promise<void> =>
    request(`/profiles/${id}`, { method: 'DELETE' }),
}

// ── Brokers ───────────────────────────────────────────────────────────────

export const brokersApi = {
  list: (): Promise<Broker[]> =>
    request('/brokers'),
}

// ── Instruments ───────────────────────────────────────────────────────────

export const instrumentsApi = {
  listByBroker: (brokerId: number): Promise<Instrument[]> =>
    request(`/brokers/${brokerId}/instruments`),

  create: (brokerId: number, data: InstrumentCreate): Promise<Instrument> =>
    request(`/brokers/${brokerId}/instruments`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
}

// ── Strategies (global + profile-specific) ───────────────────────────────

export const strategiesApi = {
  /**
   * List strategies visible to a profile.
   * Returns global (profile_id=null) + profile-specific strategies.
   * Without profileId → global only.
   */
  list: (profileId?: number): Promise<Strategy[]> => {
    const qs = profileId !== undefined ? `?profile_id=${profileId}` : ''
    return request(`/strategies${qs}`)
  },

  /** Create a global strategy (profile_id = null — shared across all profiles). */
  createGlobal: (data: StrategyCreate): Promise<Strategy> =>
    request('/strategies', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  /** Update a global strategy. */
  updateGlobal: (strategyId: number, data: StrategyUpdate): Promise<Strategy> =>
    request(`/strategies/${strategyId}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  /** Archive (soft-delete) a global strategy. */
  archiveGlobal: (strategyId: number): Promise<void> =>
    request(`/strategies/${strategyId}`, { method: 'DELETE' }),

  /** Append a screenshot to a global strategy's gallery. */
  addGlobalScreenshot: async (strategyId: number, file: File): Promise<Strategy> => {
    const form = new FormData()
    form.append('file', file)
    const res = await fetch(`${BASE}/strategies/${strategyId}/screenshots`, {
      method: 'POST',
      body: form,
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({ detail: res.statusText }))
      throw new Error(typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail))
    }
    return res.json() as Promise<Strategy>
  },

  /** Remove a screenshot from a global strategy. */
  removeGlobalScreenshot: (strategyId: number, url: string): Promise<Strategy> => {
    const b64 = btoa(url).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
    return request(`/strategies/${strategyId}/screenshots/${b64}`, { method: 'DELETE' })
  },

  /** Create a profile-specific strategy. */
  create: (profileId: number, data: StrategyCreate): Promise<Strategy> =>
    request(`/profiles/${profileId}/strategies`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  /** Alias kept for StrategiesSettingsPage compatibility. */
  createForProfile: (profileId: number, data: StrategyCreate): Promise<Strategy> =>
    request(`/profiles/${profileId}/strategies`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  update: (profileId: number, strategyId: number, data: StrategyUpdate): Promise<Strategy> =>
    request(`/profiles/${profileId}/strategies/${strategyId}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  delete: (profileId: number, strategyId: number): Promise<void> =>
    request(`/profiles/${profileId}/strategies/${strategyId}`, { method: 'DELETE' }),

  /** Append a screenshot to a profile strategy's gallery. */
  addScreenshot: async (profileId: number, strategyId: number, file: File): Promise<Strategy> => {
    const form = new FormData()
    form.append('file', file)
    const res = await fetch(`${BASE}/profiles/${profileId}/strategies/${strategyId}/screenshots`, {
      method: 'POST',
      body: form,
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({ detail: res.statusText }))
      throw new Error(typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail))
    }
    return res.json() as Promise<Strategy>
  },

  /** Remove a screenshot from a profile strategy. */
  removeScreenshot: (profileId: number, strategyId: number, url: string): Promise<Strategy> => {
    const b64 = btoa(url).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
    return request(`/profiles/${profileId}/strategies/${strategyId}/screenshots/${b64}`, { method: 'DELETE' })
  },
}


// ── Trades ────────────────────────────────────────────────────────────────

export const tradesApi = {
  list: (profileId: number): Promise<TradeListItem[]> =>
    request(`/trades?profile_id=${profileId}`),

  get: (tradeId: number): Promise<TradeOut> =>
    request(`/trades/${tradeId}`),

  open: (data: TradeOpen): Promise<TradeOut> =>
    request('/trades', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  close: (tradeId: number, data: TradeClose): Promise<TradeOut> =>
    request(`/trades/${tradeId}/close`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  partialClose: (tradeId: number, data: TradePartialClose): Promise<TradeOut> =>
    request(`/trades/${tradeId}/partial`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  cancel: (tradeId: number): Promise<TradeOut> =>
    request(`/trades/${tradeId}/cancel`, { method: 'POST' }),

  activate: (tradeId: number): Promise<TradeOut> =>
    request(`/trades/${tradeId}/activate`, { method: 'POST' }),

  update: (tradeId: number, data: TradeUpdate): Promise<TradeOut> =>
    request(`/trades/${tradeId}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  breakeven: (tradeId: number): Promise<TradeOut> =>
    request(`/trades/${tradeId}/breakeven`, { method: 'POST' }),

  delete: (tradeId: number): Promise<void> =>
    request(`/trades/${tradeId}`, { method: 'DELETE' }),

  /**
   * Upload an entry snapshot image (multipart/form-data).
   * Appends the URL to trade.entry_screenshot_urls.
   * Returns the updated TradeOut.
   */
  uploadEntrySnapshot: async (tradeId: number, file: File): Promise<TradeOut> => {
    const form = new FormData()
    form.append('file', file)
    const res = await fetch(`${BASE}/trades/${tradeId}/snapshots/entry`, {
      method: 'POST',
      body: form,
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({ detail: res.statusText }))
      throw new Error(typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail))
    }
    return res.json() as Promise<TradeOut>
  },

  /**
   * Upload a close snapshot image (multipart/form-data).
   * Appends the URL to trade.close_screenshot_urls.
   * Returns the updated TradeOut.
   */
  uploadCloseSnapshot: async (tradeId: number, file: File): Promise<TradeOut> => {
    const form = new FormData()
    form.append('file', file)
    const res = await fetch(`${BASE}/trades/${tradeId}/snapshots/close`, {
      method: 'POST',
      body: form,
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({ detail: res.statusText }))
      throw new Error(typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail))
    }
    return res.json() as Promise<TradeOut>
  },

  /** Remove one entry snapshot URL (by its path). */
  deleteEntrySnapshot: (tradeId: number, url: string): Promise<TradeOut> => {
    const b64 = btoa(url).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
    return request(`/trades/${tradeId}/snapshots/entry/${b64}`, { method: 'DELETE' })
  },

  /** Remove one close snapshot URL (by its path). */
  deleteCloseSnapshot: (tradeId: number, url: string): Promise<TradeOut> => {
    const b64 = btoa(url).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
    return request(`/trades/${tradeId}/snapshots/close/${b64}`, { method: 'DELETE' })
  },

  /** Save (or overwrite) a post-trade review — outcome, badge tags, and note. */
  saveReview: (tradeId: number, data: PostTradeReviewIn): Promise<TradeOut> =>
    request(`/trades/${tradeId}/review`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
}

// ── Review Tags Settings ──────────────────────────────────────────────────

export interface CustomTagDef {
  key: string
  label: string
  category: 'execution' | 'psychology' | 'market'
  positive: boolean
  /** 'tri-state': null → good (key) → bad (badKey) → null. Default: 'flag'. */
  mode?: 'flag' | 'tri-state'
  /** Key stored when state is bad (tri-state only). */
  badKey?: string
}

export interface ReviewTagsConfig {
  custom_tags: CustomTagDef[]
}

export const reviewTagsApi = {
  get: (profileId: number): Promise<{ profile_id: number; config: ReviewTagsConfig }> =>
    request(`/trades/review-tags/settings/${profileId}`),

  save: (
    profileId: number,
    config: ReviewTagsConfig,
  ): Promise<{ profile_id: number; config: ReviewTagsConfig }> =>
    request(`/trades/review-tags/settings/${profileId}`, {
      method: 'PUT',
      body: JSON.stringify({ config }),
    }),
}

// ── Stats ─────────────────────────────────────────────────────────────────

export const statsApi = {
  /**
   * GET /api/stats/winrate
   * Returns profile-level WR stats (trades_count + win_count from the profiles table).
   * The global WR is NOT returned here — it is computed in the frontend as:
   *   mean(p.win_rate_pct for p in profiles if p.has_data)
   */
  winrate: (profileId?: number): Promise<WinRateStats> => {
    const qs = profileId != null ? `?profile_id=${profileId}` : ''
    return request(`/stats/winrate${qs}`)
  },
}

// ── Trading Styles ────────────────────────────────────────────────────────

export const stylesApi = {
  list: (): Promise<TradingStyle[]> =>
    request('/trading-styles'),
}

// ── Goals ─────────────────────────────────────────────────────────────────

export const goalsApi = {
  list: (profileId: number): Promise<GoalOut[]> =>
    request(`/profiles/${profileId}/goals`),

  /** POST — creates or upserts (reactivates + updates values if already exists) */
  create: (profileId: number, data: GoalCreate): Promise<GoalOut> =>
    request(`/profiles/${profileId}/goals`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  update: (profileId: number, goalId: number, data: GoalUpdate): Promise<GoalOut> =>
    request(`/profiles/${profileId}/goals/${goalId}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  delete: (profileId: number, goalId: number): Promise<void> =>
    request(`/profiles/${profileId}/goals/${goalId}`, { method: 'DELETE' }),

  progress: (profileId: number): Promise<GoalProgressItem[]> =>
    request(`/profiles/${profileId}/goals/progress`),

  /** GET — last N completed periods, oldest-first, for history chart */
  history: (profileId: number, period = 'weekly', limit = 12): Promise<GoalHistoryItem[]> => {
    const qs = new URLSearchParams({ period, limit: String(limit) })
    return request(`/profiles/${profileId}/goals/history?${qs}`)
  },

  /** POST — log a circuit-breaker override (reason_text ≥ 20 chars) */
  createOverride: (profileId: number, data: GoalOverrideCreate): Promise<GoalOverrideOut> =>
    request(`/profiles/${profileId}/goal-overrides`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  /** GET — override history for a profile (newest first) */
  listOverrides: (profileId: number): Promise<GoalOverrideOut[]> =>
    request(`/profiles/${profileId}/goal-overrides`),
}

// ── Market Analysis ───────────────────────────────────────────────────────

export const maApi = {
  /** GET /api/market-analysis/modules */
  listModules: (): Promise<MAModule[]> =>
    request('/market-analysis/modules'),

  /** GET /api/market-analysis/modules/{id}/indicators */
  listIndicators: (moduleId: number): Promise<MAIndicator[]> =>
    request(`/market-analysis/modules/${moduleId}/indicators`),

  /** PATCH /api/market-analysis/modules/{id} — freshness windows */
  patchModule: (moduleId: number, data: { stale_hours?: number | null; warn_hours?: number | null }): Promise<MAModule> =>
    request(`/market-analysis/modules/${moduleId}`, { method: 'PATCH', body: JSON.stringify(data) }),

  /** GET /api/profiles/{id}/market-analysis/for-timeframe — session a trade on this TF should use */
  forTimeframe: (profileId: number, timeframe: string): Promise<MATimeframeLink> =>
    request(`/profiles/${profileId}/market-analysis/for-timeframe?timeframe=${encodeURIComponent(timeframe)}`),

  /** GET /api/market-analysis/sessions?profile_id=&module_id=&limit= */
  listSessions: (moduleId?: number, limit = 50, profileId?: number): Promise<MASessionListItem[]> => {
    const qs = new URLSearchParams({ limit: String(limit) })
    if (moduleId != null) qs.set('module_id', String(moduleId))
    if (profileId != null) qs.set('profile_id', String(profileId))
    return request(`/market-analysis/sessions?${qs}`)
  },

  /** GET /api/market-analysis/sessions/{id} */
  getSession: (sessionId: number): Promise<MASessionOut> =>
    request(`/market-analysis/sessions/${sessionId}`),

  /** PATCH /api/market-analysis/sessions/{id} — notes / follow-up notes / verdict only */
  updateSession: (sessionId: number, data: MASessionUpdate): Promise<MASessionOut> =>
    request(`/market-analysis/sessions/${sessionId}`, { method: 'PATCH', body: JSON.stringify(data) }),

  /** POST /api/market-analysis/sessions/{id}/screenshots/{before|after} (multipart) */
  uploadSessionScreenshot: async (sessionId: number, kind: 'before' | 'after', file: File, caption?: string | null): Promise<MASessionOut> => {
    const form = new FormData()
    form.append('file', file)
    if (caption) form.append('caption', caption)
    const res = await fetch(`${BASE}/market-analysis/sessions/${sessionId}/screenshots/${kind}`, {
      method: 'POST',
      body: form,
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({ detail: res.statusText }))
      throw new Error(typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail))
    }
    return res.json() as Promise<MASessionOut>
  },

  /** PATCH /api/market-analysis/sessions/{id}/screenshots/{kind} — set or clear a capture caption */
  setSessionScreenshotCaption: (sessionId: number, kind: 'before' | 'after', url: string, caption: string | null): Promise<MASessionOut> =>
    request(`/market-analysis/sessions/${sessionId}/screenshots/${kind}`, { method: 'PATCH', body: JSON.stringify({ url, caption }) }),

  /** DELETE /api/market-analysis/sessions/{id}/screenshots/{kind}/{url_b64} */
  deleteSessionScreenshot: (sessionId: number, kind: 'before' | 'after', url: string): Promise<MASessionOut> => {
    const token = btoa(url).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    return request(`/market-analysis/sessions/${sessionId}/screenshots/${kind}/${token}`, { method: 'DELETE' })
  },

  /** GET /api/market-analysis/sessions/{id}/linked-trades */
  getLinkedTrades: (sessionId: number): Promise<MALinkedTrades> =>
    request(`/market-analysis/sessions/${sessionId}/linked-trades`),

  /** GET /api/market-analysis/evaluation-stats */
  getEvaluationStats: (profileId?: number): Promise<MAEvaluationStats> =>
    request(`/market-analysis/evaluation-stats${profileId != null ? `?profile_id=${profileId}` : ''}`),

  /** GET /api/market-analysis/sessions/{id}/conclusion — v2 trade recommendation */
  getConclusion: (sessionId: number): Promise<MATradeConclusion> =>
    request(`/market-analysis/sessions/${sessionId}/conclusion`),

  /** GET /api/market-analysis/modules/{id}/thresholds — v2 bias thresholds from DB */
  getThresholds: (moduleId: number): Promise<{ bullish: number; bearish: number }> =>
    request(`/market-analysis/modules/${moduleId}/thresholds`),

  /** POST /api/market-analysis/sessions */
  createSession: (data: MASessionCreate): Promise<MASessionOut> =>
    request('/market-analysis/sessions', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  /** GET /api/profiles/{id}/indicator-config */
  getIndicatorConfig: (profileId: number): Promise<MAIndicatorConfigOut> =>
    request(`/profiles/${profileId}/indicator-config`),

  /** PUT /api/profiles/{id}/indicator-config */
  saveIndicatorConfig: (profileId: number, configs: MAIndicatorConfig[]): Promise<MAIndicatorConfigOut> =>
    request(`/profiles/${profileId}/indicator-config`, {
      method: 'PUT',
      body: JSON.stringify(configs),
    }),

  /** PATCH /api/market-analysis/indicators/{id} */
  patchIndicator: (indicatorId: number, data: MAIndicatorUpdate): Promise<MAIndicator> =>
    request(`/market-analysis/indicators/${indicatorId}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  /** POST /api/market-analysis/modules/{id}/indicators */
  createIndicator: (moduleId: number, data: MAIndicatorCreate): Promise<MAIndicator> =>
    request(`/market-analysis/modules/${moduleId}/indicators`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  /** DELETE /api/market-analysis/indicators/{id} */
  deleteIndicator: (indicatorId: number): Promise<void> =>
    request(`/market-analysis/indicators/${indicatorId}`, { method: 'DELETE' }),

  /** GET /api/profiles/{id}/market-analysis/staleness (profile-scoped, for dashboard widget) */
  getStaleness: (profileId: number): Promise<MAStalenessItem[]> =>
    request(`/profiles/${profileId}/market-analysis/staleness`),

  /** GET /api/market-analysis/staleness (global — last session per module across all profiles) */
  getStalenessGlobal: (): Promise<MAStalenessItem[]> =>
    request('/market-analysis/staleness'),
}

// ── Volatility (Phase 2) ──────────────────────────────────────────────────

export const volatilityApi = {
  /** GET /api/volatility/market/{timeframe} → latest Market VI snapshot */
  getMarketVI: (timeframe: string): Promise<MarketVIOut> =>
    request(`/volatility/market/${timeframe}`),

  /** GET /api/volatility/market/aggregated → cross-TF aggregated Market VI */
  getAggregatedMarketVI: (): Promise<AggregatedMarketVIOut> =>
    request('/volatility/market/aggregated'),

  /** GET /api/volatility/market/{tf}/history → last N snapshots, oldest first */
  getMarketVIHistory: (timeframe: string, limit = 96, since?: string): Promise<MarketVIOut[]> => {
    const params = new URLSearchParams({ limit: String(limit) })
    if (since) params.set('since', since)
    return request(`/volatility/market/${timeframe}/history?${params}`)
  },

  /** GET /api/volatility/pairs/{timeframe} → all per-pair VI snapshots */
  getPairsVI: (timeframe: string): Promise<PairsVIOut> =>
    request(`/volatility/pairs/${timeframe}`),

  /** GET /api/volatility/watchlist/{timeframe} → latest watchlist snapshot */
  getWatchlist: (timeframe: string): Promise<WatchlistOut> =>
    request(`/volatility/watchlist/${timeframe}`),

  /** GET /api/volatility/ema-setups → top breakout/retest setups per timeframe (profile-aware) */
  getEmaSetups: (
    profileId: number, top = 5, timeframes: string[] = ['1d', '4h', '1h'], historyTop = 15,
  ): Promise<EmaSetupsOut> =>
    request(
      `/volatility/ema-setups?profile_id=${profileId}&top=${top}&timeframes=${timeframes.join(',')}&history_top=${historyTop}`,
    ),

  /** GET /api/volatility/prices/live → BTC + ETH + XAU (cached 30s) */
  getLivePrices: (): Promise<LivePricesResponse> =>
    request('/volatility/prices/live'),

  /**
   * POST /api/volatility/run/{task} — manually queue a background task.
   * task      : 'market-vi' | 'pairs' | 'sync'
   * timeframe : required for 'market-vi' and 'pairs' (e.g. '1h')
   * Returns 202 immediately; data appears after ~15-60 s.
   */
  runTask: (
    task: 'market-vi' | 'pairs' | 'sync',
    timeframe?: string,
  ): Promise<{ status: string; task: string; timeframes: string[] | null; task_ids: string[] }> => {
    const params = timeframe ? `?timeframe=${timeframe}` : ''
    return request(`/volatility/run/${task}${params}`, { method: 'POST' })
  },

  /** GET /api/volatility/watchlists?days=N → lightweight snapshot metadata for tree view */
  listWatchlists: (days = 7): Promise<WatchlistMetaOut[]> =>
    request(`/volatility/watchlists?days=${days}`),

  /** GET /api/volatility/watchlist/snapshot/{id} → full snapshot with pairs */
  getWatchlistById: (snapshotId: number): Promise<WatchlistOut> =>
    request(`/volatility/watchlist/snapshot/${snapshotId}`),

  /** GET /api/volatility/settings/{profileId} */
  getSettings: (profileId: number): Promise<VolatilitySettingsOut> =>
    request(`/volatility/settings/${profileId}`),

  /** PUT /api/volatility/settings/{profileId} */
  updateSettings: (profileId: number, patch: object): Promise<VolatilitySettingsOut> =>
    request(`/volatility/settings/${profileId}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  /** GET /api/volatility/notifications/{profileId} */
  getNotificationSettings: (profileId: number): Promise<NotificationSettingsOut> =>
    request(`/volatility/notifications/${profileId}`),

  /** PUT /api/volatility/notifications/{profileId} */
  updateNotificationSettings: (profileId: number, patch: object): Promise<NotificationSettingsOut> =>
    request(`/volatility/notifications/${profileId}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  /** POST /api/volatility/notifications/{profileId}/test
   *  - Omit opts to test saved bots[0] from DB
   *  - Pass botToken + chatId for inline test (before saving)
   *  - Pass botIndex to test a specific saved bot by index
   */
  testNotification: (
    profileId: number,
    opts?: { botIndex?: number; botToken?: string; chatId?: string },
  ): Promise<{ status: string; message: string }> =>
    request(`/volatility/notifications/${profileId}/test`, {
      method: 'POST',
      body: JSON.stringify({
        bot_index: opts?.botIndex ?? 0,
        bot_token: opts?.botToken ?? null,
        chat_id:   opts?.chatId  ?? null,
      }),
    }),
}

// ── Risk Management ───────────────────────────────────────────────────────

export const riskApi = {
  /** GET /api/risk/budget/{profileId} */
  getBudget: (profileId: number): Promise<RiskBudgetOut> =>
    request(`/risk/budget/${profileId}`),

  /** GET /api/risk/advisor */
  getAdvisor: (params: {
    profile_id: number
    pair: string
    timeframe: string
    direction: string
    strategy_id?: number | null
    strategy_ids?: number[]
    confidence?: number | null
    ma_session_id?: number | null
  }): Promise<RiskAdvisorOut> => {
    const q = new URLSearchParams({ profile_id: String(params.profile_id), pair: params.pair, timeframe: params.timeframe, direction: params.direction })
    if (params.strategy_id != null)  q.set('strategy_id',  String(params.strategy_id))
    params.strategy_ids?.forEach(id => q.append('strategy_ids', String(id)))
    if (params.confidence  != null)  q.set('confidence',   String(params.confidence))
    if (params.ma_session_id != null) q.set('ma_session_id', String(params.ma_session_id))
    return request(`/risk/advisor?${q.toString()}`)
  },

  /** GET /api/risk/settings/{profileId} */
  getSettings: (profileId: number): Promise<RiskSettingsOut> =>
    request(`/risk/settings/${profileId}`),

  /** PUT /api/risk/settings/{profileId} */
  updateSettings: (profileId: number, config: Record<string, unknown>): Promise<RiskSettingsOut> =>
    request(`/risk/settings/${profileId}`, {
      method: 'PUT',
      body: JSON.stringify({ config }),
    }),

  /** GET /api/risk/pair-vi */
  getPairVI: (pair: string, timeframe: string): Promise<PairVIOut> =>
    request(`/risk/pair-vi?pair=${encodeURIComponent(pair)}&timeframe=${encodeURIComponent(timeframe)}`),
}

// ── Kraken Execution (Phase 5) ──────────────────────────────────────────────
export const automationApi = {
  /** GET /api/kraken-execution/settings/{profileId} */
  getSettings: (profileId: number): Promise<AutomationSettingsOut> =>
    request(`/kraken-execution/settings/${profileId}`),

  /** PUT /api/kraken-execution/settings/{profileId} */
  updateSettings: (profileId: number, patch: AutomationSettingsUpdateIn): Promise<AutomationSettingsOut> =>
    request(`/kraken-execution/settings/${profileId}`, { method: 'PUT', body: JSON.stringify(patch) }),

  /** POST /api/kraken-execution/settings/{profileId}/test-connection */
  testConnection: (profileId: number): Promise<ConnectionTestOut> =>
    request(`/kraken-execution/settings/${profileId}/test-connection`, { method: 'POST' }),

  /** GET /api/kraken-execution/orders/{tradeId} */
  getOrders: (tradeId: number): Promise<KrakenOrderOut[]> =>
    request(`/kraken-execution/orders/${tradeId}`),

  /** POST /api/kraken-execution/trades/{tradeId}/open */
  openTrade: (tradeId: number, opts?: OpenTradeIn): Promise<KrakenOrderOut> =>
    request(`/kraken-execution/trades/${tradeId}/open`, {
      method: 'POST',
      body: opts ? JSON.stringify(opts) : undefined,
    }),

  /** POST /api/kraken-execution/trades/{tradeId}/close */
  closeTrade: (tradeId: number): Promise<KrakenOrderOut> =>
    request(`/kraken-execution/trades/${tradeId}/close`, { method: 'POST' }),

  /** POST /api/kraken-execution/trades/{tradeId}/breakeven */
  moveToBreakeven: (tradeId: number): Promise<KrakenOrderOut> =>
    request(`/kraken-execution/trades/${tradeId}/breakeven`, { method: 'POST' }),

  /** POST /api/kraken-execution/trades/{tradeId}/cancel-entry */
  cancelEntry: (tradeId: number): Promise<KrakenOrderOut> =>
    request(`/kraken-execution/trades/${tradeId}/cancel-entry`, { method: 'POST' }),

  /** POST /api/kraken-execution/trades/{tradeId}/sync-fill
   *  Check if a pending LIMIT entry was filled. On fill: activates trade + places SL/TP.
   */
  syncFill: (tradeId: number): Promise<{ filled: boolean; fill_price: number | null; skipped?: boolean }> =>
    request(`/kraken-execution/trades/${tradeId}/sync-fill`, { method: 'POST' }),

  /** POST /api/kraken-execution/trades/{tradeId}/sync-sl-tp
   *  Check Kraken fills for SL/TP orders of an open/partial trade.
   *  On fill: reconciles trade status, PnL and profile capital via canonical service.
   */
  syncSlTp: (tradeId: number): Promise<{ processed: number; events: { role: string; fill_price: number }[]; skipped?: boolean }> =>
    request(`/kraken-execution/trades/${tradeId}/sync-sl-tp`, { method: 'POST' }),

  /** POST /api/kraken-execution/trades/{tradeId}/retry-sl
   *  Re-attempt SL placement for a trade whose SL failed or was never placed.
   *  Cancels existing error SL rows and places a fresh stop order.
   */
  retrySl: (tradeId: number): Promise<KrakenOrderOut> =>
    request(`/kraken-execution/trades/${tradeId}/retry-sl`, { method: 'POST' }),

  /** POST /api/kraken-execution/trades/{tradeId}/recover-orphaned
   *  Sync an open trade that was closed externally on Kraken.
   *  Returns {closed, exit_price?, symbol?, reason?, still_open_on_kraken?}.
   */
  recoverOrphaned: (tradeId: number): Promise<{
    closed: boolean
    exit_price?: number
    symbol?: string
    reason?: string
    still_open_on_kraken?: boolean
  }> =>
    request(`/kraken-execution/trades/${tradeId}/recover-orphaned`, { method: 'POST' }),

  /** GET /api/kraken-execution/mark-price/{symbol} — public, no auth required */
  getMarkPrice: (symbol: string): Promise<{ symbol: string; mark_price: number }> =>
    request(`/kraken-execution/mark-price/${encodeURIComponent(symbol)}`),

  /** GET /api/kraken-execution/account/{profileId} — real-time Kraken margin */
  getAccountStatus: (profileId: number): Promise<{
    available_margin: number | null
    initial_margin:   number | null
    portfolio_value:  number | null
    pnl:              number | null
    open_positions:   { symbol: string; side: string; size: number; price: number }[]
  }> =>
    request(`/kraken-execution/account/${profileId}`),
}

// ── Analytics (Phase 6A) ──────────────────────────────────────────────────

export const analyticsApi = {
  /** GET /api/analytics/performance/{profileId}?period=30d&scope=all */
  getPerformance: (profileId: number, period = '30d', scope = 'all'): Promise<PerformanceReport> =>
    request(`/analytics/performance/${profileId}?period=${period}&scope=${scope}`),

  /** GET /api/analytics/strengths/{profileId} — best session / strategy / confidence, in R */
  getStrengths: (profileId: number): Promise<StrengthsReport> =>
    request(`/analytics/strengths/${profileId}`),

  /** GET /api/analytics/settings/{profileId} */
  getSettings: (profileId: number): Promise<AnalyticsSettingsOut> =>
    request(`/analytics/settings/${profileId}`),

  /** PUT /api/analytics/settings/{profileId} */
  updateSettings: (profileId: number, data: AnalyticsSettingsUpdateIn): Promise<AnalyticsSettingsOut> =>
    request(`/analytics/settings/${profileId}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  /** GET /api/analytics/ai-keys/{profileId} — status only, never raw keys */
  getAIKeysStatus: (profileId: number): Promise<AIKeysStatusOut> =>
    request(`/analytics/ai-keys/${profileId}`),

  /** PUT /api/analytics/ai-keys/{profileId} — save / clear encrypted keys */
  updateAIKeys: (profileId: number, data: AIKeysUpdateIn): Promise<AIKeysStatusOut> =>
    request(`/analytics/ai-keys/${profileId}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  /** POST /api/analytics/ai/generate/{profileId}?period=30d — trigger AI generation */
  generateSummary: (profileId: number, period = '30d'): Promise<AIGenerateOut> =>
    request(`/analytics/ai/generate/${profileId}?period=${period}`, { method: 'POST' }),

  /** DELETE /api/analytics/ai/cache/{profileId}?period=30d — clear cached summary */
  clearCache: (profileId: number, period = '30d'): Promise<void> =>
    request(`/analytics/ai/cache/${profileId}?period=${period}`, { method: 'DELETE' }),
}

// ── Ritual (Phase 6B) ────────────────────────────────────────────────────

const R = (profileId: number) => `/profiles/${profileId}/ritual`

const wlQuery = (sessionType: string, topN?: number, timeframes?: string[]): string => {
  const p = new URLSearchParams({ session_type: sessionType })
  if (topN) p.set('top_n', String(topN))
  if (timeframes && timeframes.length > 0) p.set('timeframes', timeframes.join(','))
  return `?${p.toString()}`
}

export const ritualApi = {
  getSettings:  (pid: number): Promise<RitualSettings> =>
    request(`${R(pid)}/settings`),
  updateSettings: (pid: number, config: Record<string, unknown>): Promise<RitualSettings> =>
    request(`${R(pid)}/settings`, { method: 'PUT', body: JSON.stringify({ config }) }),

  getSteps: (pid: number, sessionType: string): Promise<RitualStep[]> =>
    request(`${R(pid)}/steps/${sessionType}`),
  updateStep: (pid: number, stepId: number, data: Partial<RitualStep>): Promise<RitualStep> =>
    request(`${R(pid)}/steps/${stepId}`, { method: 'PATCH', body: JSON.stringify(data) }),
  resetSteps: (pid: number, sessionType: string): Promise<RitualStep[]> =>
    request(`${R(pid)}/steps/${sessionType}/reset`, { method: 'POST' }),

  listPinned: (pid: number, includeExpired = false): Promise<PinnedPair[]> =>
    request(`${R(pid)}/pinned?include_expired=${includeExpired}`),
  addPinned: (pid: number, data: PinnedPairCreate): Promise<PinnedPair> =>
    request(`${R(pid)}/pinned`, { method: 'POST', body: JSON.stringify(data) }),
  removePinned: (pid: number, pinId: number): Promise<void> =>
    request(`${R(pid)}/pinned/${pinId}`, { method: 'DELETE' }),
  extendPinned: (pid: number, pinId: number, hours: number): Promise<PinnedPair> =>
    request(`${R(pid)}/pinned/${pinId}/extend`, { method: 'POST', body: JSON.stringify({ hours }) }),
  tvExportPinnedUrl: (pid: number): string =>
    `/api${R(pid)}/pinned/tv-export`,

  listSessions: (pid: number, limit = 20): Promise<RitualSession[]> =>
    request(`${R(pid)}/sessions?limit=${limit}`),
  getActiveSession: (pid: number): Promise<RitualSession | null> =>
    request(`${R(pid)}/sessions/active`),
  startSession: (pid: number, sessionType: string): Promise<RitualSession> =>
    request(`${R(pid)}/sessions`, { method: 'POST', body: JSON.stringify({ session_type: sessionType }) }),
  completeStep: (pid: number, sessionId: number, stepLogId: number, status: 'done' | 'skipped', output?: Record<string, unknown>): Promise<StepLog> =>
    request(`${R(pid)}/sessions/${sessionId}/steps/${stepLogId}/complete`, {
      method: 'POST', body: JSON.stringify({ status, output: output ?? {} }),
    }),
  completeSession: (pid: number, sessionId: number, outcome?: string | null, notes?: string | null): Promise<RitualSession> =>
    request(`${R(pid)}/sessions/${sessionId}/complete`, {
      method: 'POST', body: JSON.stringify({ outcome, notes }),
    }),
  abandonSession: (pid: number, sessionId: number): Promise<RitualSession> =>
    request(`${R(pid)}/sessions/${sessionId}/abandon`, { method: 'POST' }),
  sessionHeartbeat: (pid: number, sessionId: number, seconds: number): Promise<{ active_seconds: number }> =>
    request(`${R(pid)}/sessions/${sessionId}/heartbeat`, { method: 'POST', body: JSON.stringify({ seconds }) }),

  generateWatchlist: (pid: number, sessionType: string, topN?: number, timeframes?: string[]): Promise<SmartWLResult> =>
    request(`${R(pid)}/smart-watchlist/generate${wlQuery(sessionType, topN, timeframes)}`, { method: 'POST' }),
  downloadWatchlistUrl: (pid: number, sessionType: string, topN?: number, timeframes?: string[]): string =>
    `/api${R(pid)}/smart-watchlist/download${wlQuery(sessionType, topN, timeframes)}`,

  getScore: (pid: number): Promise<WeeklyScore> =>
    request(`${R(pid)}/score`),
  getScoreHistory: (pid: number, weeks = 8): Promise<WeeklyScore[]> =>
    request(`${R(pid)}/score/history?weeks=${weeks}`),
}

export const investmentApi = {
  listTrades: (profileId: number, status?: string): Promise<SpotTradeOut[]> => {
    const qs = status ? `?status=${status}` : ''
    return request(`/investment/spot-trades/${profileId}${qs}`)
  },
  createTrade: (profileId: number, data: SpotTradeCreate): Promise<SpotTradeOut> =>
    request(`/investment/spot-trades/${profileId}`, { method: 'POST', body: JSON.stringify(data) }),
  getTrade: (profileId: number, tradeId: number): Promise<SpotTradeOut> =>
    request(`/investment/spot-trades/${profileId}/${tradeId}`),
  updateTrade: (profileId: number, tradeId: number, data: SpotTradeUpdate): Promise<SpotTradeOut> =>
    request(`/investment/spot-trades/${profileId}/${tradeId}`, { method: 'PUT', body: JSON.stringify(data) }),
  closeTrade: (profileId: number, tradeId: number, data: SpotTradeClose): Promise<SpotTradeOut> =>
    request(`/investment/spot-trades/${profileId}/${tradeId}/close`, { method: 'POST', body: JSON.stringify(data) }),
  cancelTrade: (profileId: number, tradeId: number): Promise<SpotTradeOut> =>
    request(`/investment/spot-trades/${profileId}/${tradeId}/cancel`, { method: 'POST' }),

  listDeposits: (profileId: number): Promise<DepositOut[]> =>
    request(`/investment/deposits/${profileId}`),
  createDeposit: (profileId: number, data: DepositCreate): Promise<DepositOut> =>
    request(`/investment/deposits/${profileId}`, { method: 'POST', body: JSON.stringify(data) }),
  updateDeposit: (profileId: number, depositId: number, data: DepositUpdate): Promise<DepositOut> =>
    request(`/investment/deposits/${profileId}/${depositId}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteDeposit: (profileId: number, depositId: number): Promise<void> =>
    request(`/investment/deposits/${profileId}/${depositId}`, { method: 'DELETE' }),

  getPortfolio: (profileId: number): Promise<PortfolioOut> =>
    request(`/investment/portfolio/${profileId}`),

  syncSpotInstruments: (): Promise<{ synced: number }> =>
    request('/investment/instruments/sync-spot', { method: 'POST' }),

  listInstruments: (profileId: number): Promise<Instrument[]> =>
    request(`/investment/instruments/${profileId}`),

  getSettings: (profileId: number): Promise<InvestmentSettingsOut> =>
    request(`/investment/settings/${profileId}`),
  updateSettings: (profileId: number, config: Record<string, unknown>): Promise<InvestmentSettingsOut> =>
    request(`/investment/settings/${profileId}`, { method: 'PUT', body: JSON.stringify({ config }) }),

  /** GET /api/investment/price/{symbol} — real-time ask/bid/last from Kraken Spot */
  getSpotPrice: (symbol: string): Promise<{ symbol: string; ask_price: number; bid_price: number; last_price: number }> =>
    request(`/investment/price/${encodeURIComponent(symbol)}`),

  /** POST /api/investment/spot-trades/{profileId}/{tradeId}/screenshots — upload screenshot */
  uploadSnapshot: async (profileId: number, tradeId: number, file: File): Promise<SpotTradeOut> => {
    const form = new FormData()
    form.append('file', file)
    const res = await fetch(`${BASE}/investment/spot-trades/${profileId}/${tradeId}/screenshots`, {
      method: 'POST',
      body: form,
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({ detail: res.statusText }))
      throw new Error(typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail))
    }
    return res.json() as Promise<SpotTradeOut>
  },
}

// ── Spot Volatility Engine (Phase 7) ──────────────────────────────────────────

export const spotVolatilityApi = {
  /** GET /api/spot-volatility/watchlist/{timeframe} — latest snapshot (404 if none) */
  getWatchlist: (timeframe: string): Promise<SpotWatchlistOut> =>
    request(`/spot-volatility/watchlist/${timeframe}`),

  /** GET /api/spot-volatility/watchlists?days=N — metadata list */
  listWatchlists: (days = 30): Promise<SpotWatchlistMetaOut[]> =>
    request(`/spot-volatility/watchlists?days=${days}`),

  /** GET /api/spot-volatility/watchlist-by-id/{id} — full snapshot by PK */
  getWatchlistById: (snapshotId: number): Promise<SpotWatchlistOut> =>
    request(`/spot-volatility/watchlist-by-id/${snapshotId}`),

  /** POST /api/spot-volatility/run — synchronous compute (5–15 s) */
  runTask: (timeframe: string): Promise<SpotRunResponse> =>
    request('/spot-volatility/run', {
      method: 'POST',
      body: JSON.stringify({ timeframe }),
    }),

  /** GET /api/spot-volatility/settings — global settings (auto-init) */
  getSettings: (): Promise<SpotVolatilitySettingsOut> =>
    request('/spot-volatility/settings'),

  /** PUT /api/spot-volatility/settings — deep-merge patch */
  updateSettings: (config: Record<string, unknown>): Promise<SpotVolatilitySettingsOut> =>
    request('/spot-volatility/settings', {
      method: 'PUT',
      body: JSON.stringify({ config }),
    }),
}
