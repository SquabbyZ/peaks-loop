## ��20 �� D6.e �� deferral �� production �������루2026-10-21 ʵ�⣩

**����**��`src/cli/commands/code-auto-compact-command.ts:84`��Ψһ�� `runAutoCompact` ��
`probeInflightBatch` �� production ���õ㡣

**�⵽��**��

```ts
probeInflightBatch: () => {
  // ... The empty `graphs` array is the production CLI default ...
  const out = probeInFlightBatch({ now: new Date().toISOString(), graphs: [] });
  return out.inFlightBatch === true;
}
```

`probeInFlightBatch`��`src/services/workflow/workflow-inflight-probe.ts:79`��ֻ���������ͼ��
`graphs: []` ? ѭ����һ�ζ���ִ�� ? `inFlightBatch` **��Ϊ false**��
`evaluateAutoCompactDecision` �� deferral ��֧Ҫ�� `probe?.hasInFlightBatch === true`
��`src/services/code/auto-compact-decision.ts:156`��? **�÷�֧�� production ���ɴ�**��

**Ϊʲôû���緢��**��D6.e ֻ��**���� seam**��`PEAKS_TEST_SEAM === '1'` + `--in-flight-batch`��
�¿ɴproduction ����һ��·��������·��Ϊ false�����Ը��ǵ��� seam������ production ·����

**���**��`peaks code auto-compact` **��Զ������Ϊ�����Ӵ����ڷɡ����Ƴ�ѹ��**�������� hook
matcher �� `Bash|Task` ? **ÿ�� Task �ɷ�����һ��̽��**���� 24h/partial ģʽ�� auto-fire
��ֵ�� 0.70���ȱ�׼ģʽ�� 0.80 ���磩���ڳ������������ fan-out ��;����ѹ����

**֤����Դ**��race ����ģʽ��Ƶ� Probe B��`docs/superpowers/plans/2026-10-21-race-batch-probe-results.md`����
2026-10-21���Ự `2026-10-20-session-f7f45b`��

**Ϊʲô�����Ǹ� slice ��˳����**��������Ҫ production ���õ��������ع�����ͼ
��`graphs/<wid>.json`�����ǻ�ı�**���� peaks-code ·��**����Ϊ ���� ���ڶ������ߣ����ù���һ��
�¹��ܵ� slice �ϡ�

**���ܵ��޷������þ���**��
�� production ���õ���Ķ� `graphs/` Ŀ¼����ͼι��̽�룻
�� �� `inFlightBatch` ���ɶ� dispatch ledger��`.peaks/_sub_agents/<sid>/active-dispatches.json`��
���� ���ǵ���**�������ܵ��ɷ�**��������ͼ�ڵ㣻
�� ���� D6.e �ѷ�����ɾ�� deferral ��֧�����Ĳ��� seam�������ĵ���

�� ���������������壨�����ɷ��ڷɡ������ǡ���ͼ�ڵ����ܡ���������Ҫ�� dispatch ledger �Ķ�����
ͬ��Ӱ�����·����

**ע��**������Ŀ**û��**ʵ����٢ڢ��е��κ�һ�� ���� ����ֻ���г���ѡ�����ǽ��ۡ�
---
