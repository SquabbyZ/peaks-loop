/**
 * The canonical term map: internal term, plain phrase, and the one-sentence
 * explanation the LLM gives before a choice.
 *
 * It sits beside the check for the same reason the check sits beside the lint:
 * one file, one job, and both under the repository's line cap. Every row is
 * edited by hand, so the table stays readable rather than encoded. The standard
 * at `.peaks/standards/common/plain-language.md` carries the same rows in
 * prose; a change to one is a change to the other.
 */

/** One row of the map. */
export type PlainLanguageTerm = {
  readonly term: string;
  readonly plain: string;
  readonly explanation: string;
};

/** The canonical map. The order is the map's order, not a ranking. */
export const PLAIN_LANGUAGE_TERMS: ReadonlyArray<PlainLanguageTerm> = [
  { term: 'slice', plain: '这一小步', explanation: '一次可以独立完成、独立验收的小块工作。' },
  {
    term: 'bee',
    plain: '一个可复用的做法',
    explanation: '一个分工角色，或一段可以重复使用的工作方法。'
  },
  { term: 'rid', plain: '这次需求的编号', explanation: '用来把同一次需求的产物串起来的编号。' },
  { term: 'gate', plain: '检查点', explanation: '继续之前必须通过的一道确认。' },
  { term: 'benchmark key', plain: '衡量指标', explanation: '用来比较前后效果的一个数。' },
  { term: 'manifest', plain: '配置文件', explanation: '描述一个包或技能内容的文件。' },
  { term: 'schema', plain: '数据格式', explanation: '一个文件或消息里每个字段的含义和类型。' },
  {
    term: 'setpoint',
    plain: '已确认的验收线',
    explanation: '人已经确认、之后不再悄悄改动的验收条件。'
  },
  { term: 'MVU', plain: '最小可用单元', explanation: '能独立交付、单独就有价值的最小一块。' },
  { term: 'sub-agent', plain: '派给子任务', explanation: '把一段工作交给另一个专门的角色去做。' },
  { term: 'dispatch', plain: '派给子任务', explanation: '把一段工作交给另一个专门的角色去做。' },
  { term: 'envelope', plain: '结果包', explanation: '命令返回的结构化结果。' },
  { term: 'artifact', plain: '产物', explanation: '一次工作留下的文件。' },
  { term: 'PRD', plain: '需求说明', explanation: '写清楚要做什么、不做什么的文档。' },
  { term: 'RD', plain: '实现', explanation: '写代码的那一步。' },
  { term: 'QA', plain: '验证', explanation: '独立检查做对了没有的那一步。' },
  { term: 'JSON', plain: '数据文件', explanation: '一种机器可读的文本格式。' },
  { term: 'CLI', plain: '命令行', explanation: '在终端里运行的程序接口。' },
  { term: 'loop', plain: '流程', explanation: '可以重复使用的一套工作步骤。' },
  { term: 'contract', plain: '约定', explanation: '双方确认后不再随意改的规则。' },
  { term: 'SLO', plain: '服务目标', explanation: '对服务可用程度给出的一个承诺值。' },
  { term: 'ICP', plain: '理想客户画像', explanation: '最想服务、最像典型用户的那一类人。' },
  { term: 'PMF', plain: '产品市场匹配', explanation: '做出来的东西正好是市场需要的。' },
  {
    term: 'one-way door',
    plain: '难回头的决定',
    explanation: '一旦做了就很难改回来的选择。'
  },
  { term: '0→1', plain: '从无到有', explanation: '把还没有的东西第一次做出来。' },
  { term: 'deferred', plain: '已暂缓', explanation: '先放下、以后再做，不是取消。' },
  { term: 'allPass', plain: '全部通过', explanation: '每一项检查都通过了。' },
  { term: 'needsAttention', plain: '需要注意的项', explanation: '需要人来决定的那几项。' },
  {
    term: 'create_new_loop',
    plain: '存成新的流程',
    explanation: '把这次的做法存成一个新的、可复用的流程。'
  },
  {
    term: 'update_existing_loop',
    plain: '并进已有的流程',
    explanation: '把这次的做法补进一个已经存在的流程。'
  },
  {
    term: 'trace_only',
    plain: '只留记录',
    explanation: '只保存这次的记录，不生成可复用的流程。'
  },
  {
    term: 'no-sediment outcome',
    plain: '不写长期记忆的结论',
    explanation: '这次往不往长期记忆里写东西的决定。'
  },
  { term: 'spec §6.6', plain: '规范第 6.6 节', explanation: '设计规范里讲那三个选择的那一节。' },
  { term: 'toC', plain: '面向普通消费者', explanation: '给个人用户使用的产品。' },
  { term: 'toB', plain: '面向企业', explanation: '给公司或团队使用的产品。' },
  { term: 'toG', plain: '面向政府', explanation: '给政府机构使用的产品。' },
  { term: 'route', plain: '走哪条路', explanation: '接下来交给哪个流程或角色。' },
  {
    term: 'crystallization_event',
    plain: '沉淀事件',
    explanation: '一次把做法固化成流程的记录。'
  }
];
