// ==UserScript==
// @name         GKD Snapshot 规则生成器
// @namespace    https://i.gkd.li/
// @version      1.22.7
// @description  在 i.gkd.li 快照页添加：🔆 生成规则复制到剪贴板；🔰 粘贴进所在面板的编辑框；❌ 清空该编辑框；🔱 切换 text/desc 匹配模式 + fastQuery 开关 + 仅生成 rule 项开关 + 🔀 关系选择器锚点（目标恒在末尾，跨树上/下索引）+ 📐 弱目标几何约束开关 + 🧬 使用 gkd 自生成 selfrule 开关 + 💭 GKD 匹配符与参数教程 + 📏 position 生成器 + 📍 初始锚点；🔧 v1.22.7：全部页面元素选择器集中到顶部 SEL 配置对象（静态 / 数组兜底 / 带参函数 / 子元素索引四类），站点改版只需改顶部一处
// @match        https://i.gkd.li/snapshot/*
// @match        https://i.gkd.li/i/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  /* ════════════════════════════════════════════════════════════
     ★ 页面元素选择器配置（v1.22.7 集中管理）★
     所有"在页面上查找特定元素"的选择器全部集中在这里，站点改版
     时只需修改本对象，无需翻找散落在各函数里的 querySelector。
     分四类：
     ① 字符串 —— 普通 querySelector / querySelectorAll
     ② 数组   —— 依次尝试的兜底选择器列表
     ③ 函数   —— 带参数（如 nodeId）动态生成的选择器
     ④ 索引   —— 不用选择器、按 children 序号取的子元素位置
     ════════════════════════════════════════════════════════════ */
  const SEL = {
    /* ---- 面板 / 注入作用域 ---- */
    panel: 'div.app-panel, div.GkDraggableCard',   // 「规则静态诊断」面板容器
    panelTag: 'div.n-tag',                          // 面板内按钮注入锚点标签
    editorTextarea: 'textarea.n-input__textarea-el',// 面板内规则编辑框

    /* ---- 左侧快照树 ---- */
    treeSelected: '.n-tree-node--selected',         // 当前选中的树节点
    treeNode: '.n-tree-node',                       // 任意树节点
    treeNodeContent: '.n-tree-node-content',        // 树节点内容区（模拟点击）
    treeNodeText: '.n-tree-node-content__text',     // 树节点文本
    treeNodeIndentNonLeaf: '.n-tree-node-indent:not(.n-tree-node-indent--is-leaf)', // 计算深度
    treeNodeById: (nodeId) => `.n-tree-node[data-node-id="${CSS.escape(String(nodeId))}"]`,

    /* ---- 属性表 ---- */
    table: 'table.n-table',
    tableRow: 'tbody tr',
    tableCell: 'td',
    selfRuleBtnInTable: ['td div > button.n-button', 'td button.n-button'], // 🧬 兜底列表

    /* ---- 左侧竖排工具栏 ---- */
    sidebarBar: 'div[class*="--svg-h:24px"]',

    /* ---- 快照大图 ---- */
    screenshotImg: [
      'img[class*="max-w-[calc"]',
      'body > div:nth-child(1) > div > div:nth-child(2) > img',
    ],
    hoverImg: 'div.MiniHoverImg',  // 悬浮坐标层容器
    hoverXYBoxIndex: 3,            // 坐标信息块在 overlay.children 中的序号
    hoverXIndex: 1,                // xper 所在子块序号
    hoverYIndex: 2,                // yper 所在子块序号

    /* ---- activityId 抓取 ---- */
    codeBlock: 'div.gkd_code div',   // 旧版：gkd_code 代码块内的 div
    topBarWrap: 'div.flex.flex-wrap' // 新版：顶栏容器
  };

  // ---- 按钮元素 id ----
  const BTN_ID = 'gkd-rule-gen-btn';          // 🔆
  const BTN_PASTE_ID = 'gkd-rule-paste-btn';  // 🔰
  const BTN_CLEAR_ID = 'gkd-rule-clear-btn';  // ❌
  const BTN_MODE_ID = 'gkd-rule-mode-btn';    // 🔱
  const BTN_HELP_ID = 'gkd-rule-help-btn';    // 💭
  const BTN_GEO_ID = 'gkd-rule-geo-btn';      // 📏
  const BTN_ANCHOR_ID = 'gkd-rule-anchor-btn';// 📍
  const BTN_SELFRULE_ID = 'gkd-rule-selfrule-btn'; // 🧬
  const ANCHOR_HL_CLS = 'gkd-anchor-highlight';    // 📍 锚点高亮类

  /* ---- 单一状态源---- */
  let selReady = false;      // 唯一状态：当前是否选中了带属性表的树节点
  let anchorState = null;    // 📍 固定初始锚点状态：{ nodeId, depth, name, tail, childCount, chain }

  function updateSelState() {
    selReady = !!readProps();
    return selReady;
  }

  /* ---------------- 工具函数 ---------------- */

  // 表格里的值是渲染后的字符串，需要还原成真实类型
  function parseVal(raw) {
    if (raw == null) return null;
    const t = raw.trim();
    if (t === '' || t === 'null') return null;
    if (t === 'true') return true;
    if (t === 'false') return false;
    if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
    if (
      (t.startsWith('"') && t.endsWith('"')) ||
      (t.startsWith("'") && t.endsWith("'"))
    ) {
      return t.slice(1, -1);
    }
    return t;
  }

  // 转义 GKD 选择器普通字符串里的特殊字符（双引号包裹）
  function esc(s) {
    return String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  }

  // 转义 GKD 反引号正则字符串里的特殊字符（正则模式用）
  function escBacktick(s) {
    return String(s).replace(/\\/g, '\\\\').replace(/`/g, '\\`');
  }

  /* ---------------- 匹配模式 + 各开关（🔱 记忆） ---------------- */

  const MODE_KEY = 'gkd_match_mode_v1';

  const MODES = [
    { key: 'exact', op: '', label: '精确 =', tip: '完全等于' },
    { key: 'contains', op: '*', label: '包含 *=', tip: '包含该文本' },
    { key: 'startsWith', op: '^', label: '前缀 ^=', tip: '以该文本开头' },
    { key: 'endsWith', op: '$', label: '后缀 $=', tip: '以该文本结尾' },
    { key: 'regex', op: '~', label: '正则 ~=', tip: 'Java 正则匹配' },
  ];

  // 🔀 关系选择器模式（目标属性选择器恒定放在末尾，作为快速查询入口）
  const RELATION_MODES = [
    { key: 'off', label: '❌ 关闭', tip: '不加关系锚点' },
    { key: 'auto', label: '🤖 自动兜底', tip: '无法定位时附加（空 text 触发且保留为约束）' },
    { key: 'prev', label: '⬅️ 前兄弟锚点', tip: '锚点 +(n) 目标' },
    { key: 'next', label: '➡️ 后兄弟锚点', tip: '锚点 -(n) 目标（目标在末尾）' },
    { key: 'parent', label: '⬆️ 祖先锚点', tip: '锚点 > 强中间 >K 目标' },
    { key: 'crossUp', label: '🔀 跨树·上索引（兄侧）', tip: '前旁支强锚点 +(m) 跳兄弟，目标在末尾' },
    { key: 'crossDown', label: '🔀 跨树·下索引（弟侧）', tip: '后旁支强锚点 -(m) 跳兄弟，目标在末尾' },
    { key: 'desc', label: '⬇️ 后代锚点', tip: '锚点 <n / <<n 目标（目标在末尾）' },
  ];

  let matchMode = { text: 'exact', desc: 'exact' };
  let fastQueryOn = true;
  let ruleOnlyOn = false;
  let relationMode = 'off';
  let geoOn = false;
  let useSelfRule = false; // 🧬 使用 gkd 自己生成的 selfrule 作为 matches

  function loadMode() {
    try {
      const raw = localStorage.getItem(MODE_KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        if (saved && typeof saved === 'object') {
          if (MODES.some(m => m.key === saved.text)) matchMode.text = saved.text;
          if (MODES.some(m => m.key === saved.desc)) matchMode.desc = saved.desc;
          if (typeof saved.fastQuery === 'boolean') fastQueryOn = saved.fastQuery;
          if (typeof saved.ruleOnly === 'boolean') ruleOnlyOn = saved.ruleOnly;
          if (RELATION_MODES.some(m => m.key === saved.relation)) relationMode = saved.relation;
          if (typeof saved.geo === 'boolean') geoOn = saved.geo;
          if (typeof saved.selfRule === 'boolean') useSelfRule = saved.selfRule;
        }
      }
    } catch (e) { /* 忽略 */ }
  }

  function saveMode() {
    try {
      localStorage.setItem(MODE_KEY, JSON.stringify({
        ...matchMode,
        fastQuery: fastQueryOn,
        ruleOnly: ruleOnlyOn,
        relation: relationMode,
        geo: geoOn,
        selfRule: useSelfRule,
      }));
    } catch (e) { /* 忽略 */ }
  }

  // 根据模式生成 text/desc 匹配表达式
  function buildMatchExpr(attr, value, modeKey) {
    const mode = MODES.find(m => m.key === modeKey) || MODES[0];
    if (mode.op === '~') {
      return `[${attr}~=\`${escBacktick(value)}\`]`;
    }
    return `[${attr}${mode.op}="${esc(value)}"]`;
  }

  /* ---------------- 选中节点统一检测（唯一入口） ---------------- */

  function getSelectedNodeEl() {
    return document.querySelector(SEL.treeSelected);
  }

  function getSelectedNodeId() {
    return getSelectedNodeEl()?.dataset?.nodeId ?? null;
  }

  /* ---------------- 读取属性表 ---------------- */

  function parseTable(table) {
    if (!table) return null;
    const props = {};
    table.querySelectorAll(SEL.tableRow).forEach((tr) => {
      const tds = tr.querySelectorAll(SEL.tableCell);
      if (tds.length < 2) return;
      const k = tds[0].innerText.trim();
      if (!k) return;
      props[k] = parseVal(tds[1].innerText);
    });
    return props.name ? props : null;
  }

  // 页面可能同时存在多张属性表，按表内 _id 字段与 nodeId 精确匹配
  function readPropsFor(nodeId) {
    if (nodeId == null) return null;
    for (const tb of document.querySelectorAll(SEL.table)) {
      const p = parseTable(tb);
      if (p && String(p._id) === String(nodeId)) return p;
    }
    return null;
  }

  function readProps() {
    const sel = getSelectedNodeEl();
    const p = sel ? readPropsFor(sel.dataset.nodeId) : null;
    if (p) return p;
    return parseTable(document.querySelector(SEL.table));
  }

  // ---- 🔀 异步锚点属性解析（模拟点击 → 等表刷新 → 读 → 还原选中） ----

  function clickTreeNode(el) {
    el.querySelector(SEL.treeNodeContent)?.click();
  }

  async function waitPropsFor(nodeId, timeout = 1500) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const p = readPropsFor(nodeId);
      if (p) return p;
      await new Promise(r => setTimeout(r, 40));
    }
    return null;
  }

  // 依次点击 infos 里的节点读取真实属性，结束后还原原选中节点
  async function resolveNodeProps(infos) {
    const out = new Map();
    if (!infos || !infos.length) return out;
    const sel = getSelectedNodeEl();
    toast('🔍 正在读取锚点节点属性…', 'warn');
    try {
      for (const info of infos) {
        if (info?.nodeId == null) continue;
        const el = document.querySelector(SEL.treeNodeById(info.nodeId));
        if (!el) continue;
        clickTreeNode(el);
        const p = await waitPropsFor(info.nodeId);
        if (p) out.set(String(info.nodeId), p);
      }
    } finally {
      if (sel && document.body.contains(sel)) {
        clickTreeNode(sel);
        await waitPropsFor(sel.dataset.nodeId, 600);
      }
    }
    return out;
  }

  /* ---------------- 🔀 树结构解析 v7 ---------------- */

  const IDENT_RE = /^[_a-zA-Z][_a-zA-Z0-9]*$/;

  // 解析树节点标签："RelativeLayout [2] : splash_root" → { name, childCount, tail }
  function parseNodeLabel(text) {
    const t = String(text || '').trim();
    if (!t) return { name: '', childCount: null, tail: null };
    let name = t, tail = null;
    const sep = t.indexOf(' : ');
    if (sep >= 0) {
      tail = t.slice(sep + 3).trim();
      name = t.slice(0, sep).trim();
    } else {
      const m2 = t.match(/:\s(.+)$/);
      if (m2) {
        tail = m2[1].trim();
        name = t.slice(0, m2.index).trim();
      }
    }
    let childCount = null;
    const m3 = name.match(/\[(\d+)\]$/);
    if (m3) {
      childCount = Number(m3[1]);
      name = name.slice(0, m3.index).trim();
    }
    return { name, childCount, tail };
  }

  function treeNodeDepth(el) {
    return el.querySelectorAll(SEL.treeNodeIndentNonLeaf).length;
  }

  function nodeToInfo(el) {
    return {
      nodeId: el?.dataset?.nodeId ?? null,
      depth: el ? treeNodeDepth(el) : null,
      ...parseNodeLabel(el?.querySelector(SEL.treeNodeText)?.innerText || ''),
    };
  }

  // 锚点表达式是否含强定位属性（vid/id/text/desc）
  function isStrongExpr(expr) {
    return /\[(?:vid|id|text|desc)[!~^$*|]?=/.test(expr || '');
  }

  // 同名兄弟检测（同步扫 DOM，零点击开销）
  function hasSameNameSibling() {
    const sel = getSelectedNodeEl();
    if (!sel) return false;
    const nodes = [...document.querySelectorAll(SEL.treeNode)];
    const i = nodes.indexOf(sel);
    if (i < 0) return false;
    const d = treeNodeDepth(sel);
    const myName = parseNodeLabel(sel.querySelector(SEL.treeNodeText)?.innerText || '').name;
    if (!myName) return false;
    const nameOf = (el) => parseNodeLabel(el.querySelector(SEL.treeNodeText)?.innerText || '').name;
    for (let j = i - 1; j >= 0; j--) {
      const dj = treeNodeDepth(nodes[j]);
      if (dj < d) break;
      if (dj === d && nameOf(nodes[j]) === myName) return true;
    }
    for (let j = i + 1; j < nodes.length; j++) {
      const dj = treeNodeDepth(nodes[j]);
      if (dj < d) break;
      if (dj === d && nameOf(nodes[j]) === myName) return true;
    }
    return false;
  }

  // 收集选中节点的完整上下文（在锚点解析点击前快照）
  function getTreeContext() {
    const sel = getSelectedNodeEl();
    if (!sel) return null;
    const nodes = [...document.querySelectorAll(SEL.treeNode)];
    const selIdx = nodes.indexOf(sel);
    if (selIdx < 0) return null;
    const selDepth = treeNodeDepth(sel);

    const ancestors = [];
    let expect = selDepth - 1;
    for (let i = selIdx - 1; i >= 0 && expect >= 0; i--) {
      const d = treeNodeDepth(nodes[i]);
      if (d === expect) {
        ancestors.push(nodeToInfo(nodes[i]));
        expect--;
      } else if (d < expect) break;
    }

    const prevSiblings = [];
    for (let i = selIdx - 1; i >= 0; i--) {
      const d = treeNodeDepth(nodes[i]);
      if (d < selDepth) break;
      if (d === selDepth) prevSiblings.push(nodeToInfo(nodes[i]));
    }

    const nextSiblings = [];
    for (let i = selIdx + 1; i < nodes.length; i++) {
      const d = treeNodeDepth(nodes[i]);
      if (d < selDepth) break;
      if (d === selDepth) nextSiblings.push(nodeToInfo(nodes[i]));
    }

    const descendants = [];
    for (let i = selIdx + 1; i < nodes.length; i++) {
      const d = treeNodeDepth(nodes[i]);
      if (d <= selDepth) break;
      descendants.push(nodeToInfo(nodes[i]));
    }

    return { self: nodeToInfo(sel), selfDepth: selDepth, ancestors, prevSiblings, nextSiblings, descendants };
  }

  // 把树节点信息转成锚点选择器
  function buildAnchorExpr(info, props) {
    if (!info) return null;
    const parts = [];
    let shortName = '';
    if (info.name) {
      const tail = String(info.name).split('.').pop();
      if (IDENT_RE.test(tail)) shortName = tail;
      else parts.push(`[name="${esc(info.name)}"]`);
    }
    const t = info.tail;
    if (t) {
      if (props) {
        if (props.vid) parts.push(`[vid="${esc(props.vid)}"]`);
        else if (props.desc != null && String(props.desc) === t) parts.push(`[desc="${esc(props.desc)}"]`);
        else if (props.text != null && String(props.text) === t) parts.push(`[text="${esc(props.text)}"]`);
        else if (props.id) parts.push(`[id="${esc(props.id)}"]`);
        else parts.push(`[vid="${esc(t)}" || text="${esc(t)}" || desc="${esc(t)}"]`);
      } else if (/^android:id\//.test(t)) {
        parts.push(`[id="${esc(t)}"]`);
      } else {
        parts.push(`[vid="${esc(t)}" || text="${esc(t)}" || desc="${esc(t)}"]`);
      }
    } else if (info.childCount >= 2) {
      parts.push(`[childCount=${info.childCount}]`);
    }
    const expr = (shortName || '') + parts.join('');
    return expr || null;
  }

  // 路径折叠成选择器链：强中间节点保留，弱中间节点合并进精确深度间隔 >K
  function collapseChain(seq, startExpr, endExpr, propsMap) {
    const kept = [];
    let skipped = 0;
    for (let i = 1; i < seq.length; i++) {
      skipped++;
      const mid = buildAnchorExpr(seq[i], propsMap?.get(String(seq[i].nodeId)));
      if (mid && isStrongExpr(mid)) {
        kept.push({ gap: skipped, expr: mid });
        skipped = 0;
      }
    }
    const finalGap = skipped + 1;
    let out = startExpr;
    for (const k of kept) out += (k.gap === 1 ? ' > ' : ` >${k.gap} `) + k.expr;
    out += (finalGap === 1 ? ' > ' : ` >${finalGap} `) + endExpr;
    return out;
  }

  // 🔀 依据 relationMode 生成带锚点的表达式，失败返回 null
  async function tryApplyRelation(baseExpr, p, hasRealDistinction) {
    if (relationMode === 'off' || !baseExpr) return null;
    if (relationMode === 'auto' && hasRealDistinction) return null;

    const ctx = getTreeContext();
    if (!ctx) return null;

    const parentValid = (info) =>
      info && (info.nodeId == null || p._pid == null || String(info.nodeId) === String(p._pid));

    const prevAnchor = async () => {
      const pick = ctx.prevSiblings.find(s => s.tail);
      if (!pick) return null;
      const gap = ctx.prevSiblings.indexOf(pick) + 1;
      const pm = await resolveNodeProps([pick]);
      const a = buildAnchorExpr(pick, pm.get(String(pick.nodeId)));
      if (!a) return null;
      return gap === 1 ? `${a} + ${baseExpr}` : `${a} +(${gap}) ${baseExpr}`;
    };

    const nextAnchor = async () => {
      const pick = ctx.nextSiblings.find(s => s.tail);
      if (!pick) return null;
      const gap = ctx.nextSiblings.indexOf(pick) + 1;
      const pm = await resolveNodeProps([pick]);
      const a = buildAnchorExpr(pick, pm.get(String(pick.nodeId)));
      if (!a) return null;
      return gap === 1 ? `${a} - ${baseExpr}` : `${a} -(${gap}) ${baseExpr}`;
    };

    const vertAnchor = async () => {
      if (!ctx.ancestors.length) return null;
      let pick = ctx.ancestors.findIndex(x => x.tail);
      if (pick < 0) pick = 0;
      const info = ctx.ancestors[pick];
      if (pick === 0) {
        if (!parentValid(info)) return null;
        const pm = await resolveNodeProps([info]);
        const a = buildAnchorExpr(info, pm.get(String(info.nodeId)));
        return a ? `${a} > ${baseExpr}` : null;
      }
      if (!parentValid(ctx.ancestors[0])) {
        const pm = await resolveNodeProps([info]);
        const a = buildAnchorExpr(info, pm.get(String(info.nodeId)));
        return a ? `${a} >n ${baseExpr}` : null;
      }
      const seq = [info, ...ctx.ancestors.slice(0, pick).reverse()];
      const pm = await resolveNodeProps(seq.filter(x => x.tail));
      const a = buildAnchorExpr(info, pm.get(String(info.nodeId)));
      if (!a) return null;
      return collapseChain(seq, a, baseExpr, pm);
    };

    const descAnchor = async () => {
      const pick = ctx.descendants.find(s => s.tail);
      if (!pick) return null;
      const pm = await resolveNodeProps([pick]);
      const a = buildAnchorExpr(pick, pm.get(String(pick.nodeId)));
      if (!a) return null;
      const direct = pick.depth === ctx.selfDepth + 1;
      return direct ? `${a} <n ${baseExpr}` : `${a} <<n ${baseExpr}`;
    };

    // 🔀 跨树追踪锚点（上/下索引两方向）
    const crossTreeAnchor = async (dir) => {
      if (ctx.ancestors.length && !parentValid(ctx.ancestors[0])) return null;

      const nodes = [...document.querySelectorAll(SEL.treeNode)];
      if (!nodes.length) return null;
      const infos = nodes.map(nodeToInfo);
      const idxById = new Map();
      nodes.forEach((el, i) => {
        const id = el?.dataset?.nodeId;
        if (id != null) idxById.set(String(id), i);
      });

      const mounts = [];
      const selfIdx = ctx.self.nodeId != null ? idxById.get(String(ctx.self.nodeId)) : undefined;
      if (selfIdx != null) mounts.push({ info: ctx.self, idx: selfIdx, upSteps: 0 });
      for (const anc of ctx.ancestors) {
        if (anc.nodeId == null) continue;
        const i = idxById.get(String(anc.nodeId));
        if (i == null) continue;
        let contiguous = true;
        for (let d = ctx.selfDepth - 1, t = 0; d >= anc.depth; d--, t++) {
          if (!ctx.ancestors[t] || ctx.ancestors[t].depth !== d) {
            contiguous = false;
            break;
          }
        }
        if (contiguous) mounts.push({ info: anc, idx: i, upSteps: ctx.selfDepth - anc.depth });
      }
      if (!mounts.length) return null;

      const ordCache = new Array(infos.length).fill(null);
      const ordAt = (i) => {
        if (ordCache[i] != null) return ordCache[i];
        const d = infos[i].depth;
        let j = i, ord = 0;
        while (j > 0 && infos[j - 1].depth >= d) {
          if (infos[j - 1].depth === d) ord++;
          j--;
        }
        return (ordCache[i] = ord);
      };

      const sameParentRun = (i, j) => {
        if (i === j) return true;
        const d = infos[i].depth;
        if (infos[j].depth !== d) return false;
        const lo = Math.min(i, j), hi = Math.max(i, j);
        for (let t = lo + 1; t < hi; t++) if (infos[t].depth < d) return false;
        return true;
      };

      const excluded = new Set(mounts.map(m => String(m.info.nodeId)));
      for (const dsc of ctx.descendants) {
        if (dsc.nodeId != null) excluded.add(String(dsc.nodeId));
      }

      const cands = [];
      for (let i = 0; i < infos.length; i++) {
        const s = infos[i];
        if (!s.tail) continue;
        if (s.nodeId != null && excluded.has(String(s.nodeId))) continue;
        const up = [{ info: s, idx: i }];
        let expect = s.depth - 1;
        for (let j = i - 1; j >= 0 && expect >= 0; j--) {
          if (infos[j].depth === expect) {
            up.push({ info: infos[j], idx: j });
            expect--;
          } else if (infos[j].depth < expect) break;
        }
        for (let k = 0; k < up.length; k++) {
          const a = up[k];
          for (const mt of mounts) {
            if (a.idx === mt.idx) continue;
            if (!sameParentRun(a.idx, mt.idx)) continue;
            const oa = ordAt(a.idx), ob = ordAt(mt.idx);
            if (dir === 'up' ? oa >= ob : oa <= ob) continue;
            const m = Math.abs(ob - oa);
            if (m < 1) continue;
            cands.push({ sIdx: i, k, up, a, mount: mt, m, cost: k + m + mt.upSteps });
          }
        }
      }
      if (!cands.length) return null;
      cands.sort((x, y) => x.cost - y.cost || x.m - y.m || x.k - y.k);

      for (const c of cands.slice(0, 4)) {
        const sInfo = infos[c.sIdx];
        const aInfo = c.a.info;
        const bInfo = c.mount.info;
        const isSelfMount = c.mount.upSteps === 0;

        const need = [];
        const seen = new Set();
        const addNeed = (info) => {
          if (info?.nodeId == null) return;
          const key = String(info.nodeId);
          if (seen.has(key)) return;
          seen.add(key);
          need.push({ nodeId: info.nodeId });
        };
        addNeed(sInfo);
        addNeed(aInfo);
        if (!isSelfMount) addNeed(bInfo);
        const pm = await resolveNodeProps(need);
        const sProps = sInfo.nodeId != null ? (pm.get(String(sInfo.nodeId)) || null) : null;
        const aProps = aInfo.nodeId != null ? (pm.get(String(aInfo.nodeId)) || null) : null;
        const bProps = isSelfMount ? p : (bInfo.nodeId != null ? (pm.get(String(bInfo.nodeId)) || null) : null);

        if (aProps && bProps && aProps._pid != null && bProps._pid != null &&
            String(aProps._pid) !== String(bProps._pid)) continue;

        let m = c.m;
        if (aProps && bProps && typeof aProps.index === 'number' && typeof bProps.index === 'number') {
          m = Math.abs(bProps.index - aProps.index);
          const aBefore = aProps.index < bProps.index;
          if (dir === 'up' ? !aBefore : aBefore) continue;
        }
        if (m < 1) continue;

        const sExpr = buildAnchorExpr(sInfo, sProps);
        if (!sExpr) continue;

        const weakMid = (info, props) => buildAnchorExpr(info, props) || '*';

        let out = sExpr;
        if (c.k >= 1) {
          for (let t = 1; t < c.k; t++) out += ' <n ' + weakMid(c.up[t].info, null);
          out += ' <n ' + weakMid(aInfo, aProps);
        }
        const hop = (m === 1 ? (dir === 'up' ? ' + ' : ' - ') : ` ${dir === 'up' ? '+' : '-'}(${m}) `);
        if (isSelfMount) {
          out += hop + baseExpr;
        } else {
          const bExpr = weakMid(bInfo, bProps);
          const downMids = ctx.ancestors.filter(x => x.depth > bInfo.depth).reverse();
          out += hop + collapseChain([bInfo, ...downMids], bExpr, baseExpr, pm);
        }
        return out;
      }
      return null;
    };

    if (relationMode === 'prev') return await prevAnchor();
    if (relationMode === 'next') return await nextAnchor();
    if (relationMode === 'parent') return await vertAnchor();
    if (relationMode === 'desc') return await descAnchor();
    if (relationMode === 'crossUp') return await crossTreeAnchor('up');
    if (relationMode === 'crossDown') return await crossTreeAnchor('down');
    return (await prevAnchor()) || (await vertAnchor()) || (await crossTreeAnchor('up')) ||
           (await crossTreeAnchor('down')) || (await descAnchor()) || (await nextAnchor());
  }

  /* ---------------- 📍 固定初始锚点 ---------------- */

  function applyAnchorHighlight() {
    document.querySelectorAll(`.${ANCHOR_HL_CLS}`).forEach((n) => n.classList.remove(ANCHOR_HL_CLS));
    if (!anchorState?.nodeId) return;
    document
      .querySelector(SEL.treeNodeById(anchorState.nodeId))
      ?.classList.add(ANCHOR_HL_CLS);
  }

  function updateAnchorBtnVisual() {
    document.querySelectorAll(`#${BTN_ANCHOR_ID}`).forEach((btn) => {
      if (anchorState) {
        btn.dataset.activeBg = '#f0a020';
        btn.style.background = '#f0a020';
        btn.style.color = '#fff';
        btn.title = `📍 初始锚点已设置：${anchorState.tail || anchorState.name || anchorState.nodeId}\n生成规则时优先以它为链路起点索引到目标（再次点击取消）`;
      } else {
        delete btn.dataset.activeBg;
        btn.style.background = 'transparent';
        btn.style.color = '';
        btn.title = '📍 设置初始锚点：选中树节点后点击，链式规则（祖先/兄弟/跨树）将优先从它出发（再次点击取消）';
      }
    });
  }

  async function readPropsById(nodeId) {
    if (nodeId == null) return null;
    const pm = await resolveNodeProps([{ nodeId }]);
    return pm.get(String(nodeId)) || null;
  }

  // 📍 以固定锚点为起点生成到目标的链路（目标恒在末尾），失败返回 null
  async function tryApplyFixedAnchor(baseExpr, p, hasRealDistinction) {
    if (!anchorState || !baseExpr) return null;
    const ctx = getTreeContext();
    if (!ctx) return null;
    const A = anchorState;

    if (A.nodeId != null && String(A.nodeId) === String(ctx.self.nodeId)) return null;

    const parentValid = (info) =>
      info && (info.nodeId == null || p._pid == null || String(info.nodeId) === String(p._pid));
    const sameId = (x) => x.nodeId != null && String(x.nodeId) === String(A.nodeId);

    // ① 锚点是目标的祖先
    const ancIdx = ctx.ancestors.findIndex(sameId);
    if (ancIdx >= 0) {
      const aExpr = buildAnchorExpr(A, await readPropsById(A.nodeId));
      if (!aExpr) return null;
      let contiguous = true;
      for (let t = 0; t <= ancIdx; t++) {
        if (!ctx.ancestors[t] || ctx.ancestors[t].depth !== ctx.selfDepth - 1 - t) {
          contiguous = false;
          break;
        }
      }
      if (!contiguous || !parentValid(ctx.ancestors[0])) return `${aExpr} >n ${baseExpr}`;
      const seq = [A, ...ctx.ancestors.slice(0, ancIdx).reverse()];
      const pm = await resolveNodeProps(seq.filter((x) => x.tail && x.nodeId != null));
      const aProps = pm.get(String(A.nodeId)) || null;
      return collapseChain(seq, buildAnchorExpr(A, aProps) || aExpr, baseExpr, pm);
    }

    // ② 锚点是目标的后代
    if (ctx.descendants.some(sameId)) {
      const aExpr = buildAnchorExpr(A, await readPropsById(A.nodeId));
      if (!aExpr) return null;
      return A.depth === ctx.selfDepth + 1 ? `${aExpr} <n ${baseExpr}` : `${aExpr} <<n ${baseExpr}`;
    }

    // ③ 锚点与目标互为兄弟
    const prevIdx = ctx.prevSiblings.findIndex(sameId);
    if (prevIdx >= 0) {
      const gap = prevIdx + 1;
      const aExpr = buildAnchorExpr(A, await readPropsById(A.nodeId));
      return aExpr ? (gap === 1 ? `${aExpr} + ${baseExpr}` : `${aExpr} +(${gap}) ${baseExpr}`) : null;
    }
    const nextIdx = ctx.nextSiblings.findIndex(sameId);
    if (nextIdx >= 0) {
      const gap = nextIdx + 1;
      const aExpr = buildAnchorExpr(A, await readPropsById(A.nodeId));
      return aExpr ? (gap === 1 ? `${aExpr} - ${baseExpr}` : `${aExpr} -(${gap}) ${baseExpr}`) : null;
    }

    // ④ 跨树
    if (ctx.ancestors.length && !parentValid(ctx.ancestors[0])) return null;
    const mounts = [{ info: ctx.self, down: 0 }];
    for (let t = 0; t < ctx.ancestors.length; t++) {
      let contiguous = true;
      for (let j = 0; j <= t; j++) {
        if (!ctx.ancestors[j] || ctx.ancestors[j].depth !== ctx.selfDepth - 1 - j) {
          contiguous = false;
          break;
        }
      }
      if (!contiguous) break;
      mounts.push({ info: ctx.ancestors[t], down: t + 1 });
    }
    const aCands = [{ info: A, up: 0 }, ...A.chain.map((c, i) => ({ info: c, up: i + 1 }))];
    const pairs = [];
    for (const ac of aCands) {
      for (const mt of mounts) {
        if (ac.info.depth !== mt.info.depth) continue;
        if (ac.info.nodeId != null && mt.info.nodeId != null &&
            String(ac.info.nodeId) === String(mt.info.nodeId)) continue;
        pairs.push({ a: ac.info, k: ac.up, b: mt.info, down: mt.down, cost: ac.up + mt.down });
      }
    }
    if (!pairs.length) return null;
    pairs.sort((x, y) => x.cost - y.cost);

    for (const pr of pairs.slice(0, 4)) {
      const need = [];
      const seen = new Set();
      const addNeed = (info) => {
        if (info?.nodeId == null) return;
        const key = String(info.nodeId);
        if (!seen.has(key)) {
          seen.add(key);
          need.push({ nodeId: info.nodeId });
        }
      };
      addNeed(A);
      addNeed(pr.a);
      if (pr.down > 0) addNeed(pr.b);
      const pm = await resolveNodeProps(need);
      const aProps = pr.a.nodeId != null ? pm.get(String(pr.a.nodeId)) || null : null;
      const bProps = pr.down === 0 ? p : (pr.b.nodeId != null ? pm.get(String(pr.b.nodeId)) || null : null);
      if (aProps && bProps && aProps._pid != null && bProps._pid != null &&
          String(aProps._pid) !== String(bProps._pid)) continue;
      if (!(typeof aProps?.index === 'number' && typeof bProps?.index === 'number')) continue;
      const m = Math.abs(bProps.index - aProps.index);
      if (m < 1) continue;
      const dir = aProps.index < bProps.index ? 'up' : 'down';
      const sExpr = buildAnchorExpr(A, pm.get(String(A.nodeId)) || null);
      if (!sExpr) continue;
      const weakMid = (info, props) => buildAnchorExpr(info, props) || '*';
      let out = sExpr;
      for (let t = 0; t < pr.k; t++) {
        const info = t === pr.k - 1 ? pr.a : A.chain[t];
        out += ' <n ' + weakMid(info, t === pr.k - 1 ? aProps : null);
      }
      const hop = m === 1 ? (dir === 'up' ? ' + ' : ' - ') : ` ${dir === 'up' ? '+' : '-'}(${m}) `;
      if (pr.down === 0) {
        out += hop + baseExpr;
      } else {
        const bExpr = weakMid(pr.b, bProps);
        const downMids = ctx.ancestors.filter((x) => x.depth > pr.b.depth).reverse();
        out += hop + collapseChain([pr.b, ...downMids], bExpr, baseExpr, pm);
      }
      return out;
    }
    return null;
  }

  /* ---------------- ⚡ fastQuery 反转链路 ---------------- */

  function isTargetFqEligible(p) {
    return !!(p.vid || p.id || (p.text && String(p.text) !== '' && matchMode.text !== 'regex'));
  }

  function buildFqEndExpr(info, props) {
    if (!info) return null;
    if (props?.vid) return `[vid="${esc(props.vid)}"]`;
    if (props?.text && String(props.text) !== '') {
      return buildMatchExpr('text', props.text, matchMode.text === 'regex' ? 'exact' : matchMode.text);
    }
    if (props?.id) return `[id="${esc(props.id)}"]`;
    if (info.tail) {
      if (/^android:id\//.test(info.tail)) return `[id="${esc(info.tail)}"]`;
      return `[vid="${esc(info.tail)}" || text="${esc(info.tail)}"]`;
    }
    return null;
  }

  async function buildFqEndChain(ctx, p, targetExpr, info, kind, dist) {
    if (!info || info.nodeId == null) return null;
    const props = await readPropsById(info.nodeId);
    const endExpr = buildFqEndExpr(info, props);
    if (!endExpr) return null;
    const at = '@' + targetExpr;

    if (kind === 'prev' || kind === 'next') {
      let gap = dist;
      if (props && typeof props.index === 'number' && typeof p.index === 'number') {
        const before = props.index < p.index;
        if (kind === 'prev' ? !before : before) return null;
        gap = Math.abs(p.index - props.index);
      }
      if (gap < 1) return null;
      return `${at} ${kind === 'prev' ? '-' : '+'}${gap === 1 ? ' ' : `(${gap}) `}${endExpr}`;
    }

    if (kind === 'anc') {
      if (dist === 1) {
        const pv = ctx.ancestors[0] && (p._pid == null || String(ctx.ancestors[0].nodeId) === String(p._pid));
        if (!pv) return `${at} <<n ${endExpr}`;
        return `${at} <n ${endExpr}`;
      }
      let contiguous = true;
      for (let t = 0; t < dist; t++) {
        if (!ctx.ancestors[t] || ctx.ancestors[t].depth !== ctx.selfDepth - 1 - t) {
          contiguous = false;
          break;
        }
      }
      if (!contiguous) return `${at} <<n ${endExpr}`;
      let out = at;
      for (let t = 0; t <= dist - 2; t++) {
        const mid = buildAnchorExpr(ctx.ancestors[t], null) || '*';
        out += ` <n ${mid}`;
      }
      return out + ` <n ${endExpr}`;
    }

    if (kind === 'desc') {
      return info.depth === ctx.selfDepth + 1 ? `${at} > ${endExpr}` : `${at} >n ${endExpr}`;
    }

    return null;
  }

  // 🔧 📍 跨树关系的 fq 反转链
  async function buildFqCrossChain(ctx, p, targetExpr, A, pr, pm) {
    const sProps = pm.get(String(A.nodeId)) || null;
    const sFq = buildFqEndExpr(A, sProps);
    if (!sFq) return null;
    const at = '@' + targetExpr;
    const weakMid = (info, props) => buildAnchorExpr(info, props) || '*';

    let out = at;
    if (pr.down > 0) {
      for (let t = 0; t < pr.down - 1; t++) {
        out += ' <n ' + weakMid(ctx.ancestors[t], null);
      }
      out += ' <n ' + weakMid(pr.b, pm.get(String(pr.b.nodeId)) || null);
    }

    const hop = pr.m === 1
      ? (pr.dir === 'up' ? ' - ' : ' + ')
      : (pr.dir === 'up' ? ` -(${pr.m}) ` : ` +(${pr.m}) `);
    out += hop;

    if (pr.k >= 1) {
      out += weakMid(pr.a, pm.get(String(pr.a.nodeId)) || null);
      for (let t = pr.k - 2; t >= 0; t--) {
        out += ' > ' + weakMid(A.chain[t], null);
      }
      out += ' > ' + sFq; // 🔧 v1.22.3：chain[0] → S 必须用 > 连接
    } else {
      out += sFq;
    }
    return out;
  }

  async function tryApplyFqEnd(targetExpr, p) {
    const ctx = getTreeContext();
    if (!ctx) return null;
    const sameAnchor = (x) =>
      anchorState?.nodeId != null && x.nodeId != null &&
      String(x.nodeId) === String(anchorState.nodeId);

    // ① 📍 固定锚点优先
    if (anchorState?.nodeId != null && String(anchorState.nodeId) !== String(ctx.self.nodeId)) {
      const A = anchorState;
      const ancIdx = ctx.ancestors.findIndex(sameAnchor);
      if (ancIdx >= 0) {
        const r = await buildFqEndChain(ctx, p, targetExpr, ctx.ancestors[ancIdx], 'anc', ancIdx + 1);
        if (r) return r;
      }
      const dsc = ctx.descendants.find(sameAnchor);
      if (dsc) {
        const r = await buildFqEndChain(ctx, p, targetExpr, dsc, 'desc', dsc.depth - ctx.selfDepth);
        if (r) return r;
      }
      const pi = ctx.prevSiblings.findIndex(sameAnchor);
      if (pi >= 0) {
        const r = await buildFqEndChain(ctx, p, targetExpr, ctx.prevSiblings[pi], 'prev', pi + 1);
        if (r) return r;
      }
      const ni = ctx.nextSiblings.findIndex(sameAnchor);
      if (ni >= 0) {
        const r = await buildFqEndChain(ctx, p, targetExpr, ctx.nextSiblings[ni], 'next', ni + 1);
        if (r) return r;
      }
      // 📍 为跨树/无关关系 → 先尝试整链反转成 fq 收尾
      const sProps0 = await readPropsById(A.nodeId);
      const sFq0 = buildFqEndExpr(A, sProps0);
      if (sFq0) {
        const mounts = [{ info: ctx.self, down: 0 }];
        for (let t = 0; t < ctx.ancestors.length; t++) {
          let contiguous = true;
          for (let j = 0; j <= t; j++) {
            if (!ctx.ancestors[j] || ctx.ancestors[j].depth !== ctx.selfDepth - 1 - j) {
              contiguous = false;
              break;
            }
          }
          if (!contiguous) break;
          mounts.push({ info: ctx.ancestors[t], down: t + 1 });
        }
        const aCands = [{ info: A, up: 0 }, ...A.chain.map((c, i) => ({ info: c, up: i + 1 }))];
        const pairs = [];
        for (const ac of aCands) {
          for (const mt of mounts) {
            if (ac.info.depth !== mt.info.depth) continue;
            if (ac.info.nodeId != null && mt.info.nodeId != null &&
                String(ac.info.nodeId) === String(mt.info.nodeId)) continue;
            pairs.push({ a: ac.info, k: ac.up, b: mt.info, down: mt.down, cost: ac.up + mt.down });
          }
        }
        pairs.sort((x, y) => x.cost - y.cost);
        for (const pr of pairs.slice(0, 4)) {
          const need = [];
          const seen = new Set();
          const addNeed = (info) => {
            if (info?.nodeId == null) return;
            const key = String(info.nodeId);
            if (!seen.has(key)) {
              seen.add(key);
              need.push({ nodeId: info.nodeId });
            }
          };
          addNeed(A);
          addNeed(pr.a);
          if (pr.down > 0) addNeed(pr.b);
          const pm = await resolveNodeProps(need);
          const aProps = pr.a.nodeId != null ? pm.get(String(pr.a.nodeId)) || null : null;
          const bProps = pr.down === 0 ? p : (pr.b.nodeId != null ? pm.get(String(pr.b.nodeId)) || null : null);
          if (aProps && bProps && aProps._pid != null && bProps._pid != null &&
              String(aProps._pid) !== String(bProps._pid)) continue;
          if (!(typeof aProps?.index === 'number' && typeof bProps?.index === 'number')) continue;
          const m = Math.abs(bProps.index - aProps.index);
          if (m < 1) continue;
          pr.dir = aProps.index < bProps.index ? 'up' : 'down';
          pr.m = m;
          const r = await buildFqCrossChain(ctx, p, targetExpr, A, pr, pm);
          if (r) return r;
        }
        console.warn('[GKD规则生成器] 📍 跨树反转失败（无有效兄弟配对），回退 📍 正向跨树链（目标在末尾，fastQuery 将被忽略）');
      } else {
        console.warn('[GKD规则生成器] 📍 锚点自身无 vid/text/id 可快速查询属性，无法作反转收尾；回退 📍 正向跨树链（fastQuery 将被忽略）');
      }
      return null;
    }

    // ② 自动搜索：仅在未设置 📍 锚点时执行
    const cands = [];
    ctx.ancestors.forEach((a, i) => { if (a.tail) cands.push({ info: a, kind: 'anc', dist: i + 1 }); });
    ctx.descendants.forEach((d) => { if (d.tail) cands.push({ info: d, kind: 'desc', dist: d.depth - ctx.selfDepth }); });
    ctx.prevSiblings.forEach((s, i) => { if (s.tail) cands.push({ info: s, kind: 'prev', dist: i + 1 }); });
    ctx.nextSiblings.forEach((s, i) => { if (s.tail) cands.push({ info: s, kind: 'next', dist: i + 1 }); });
    cands.sort((x, y) => x.dist - y.dist);
    for (const c of cands.slice(0, 6)) {
      const r = await buildFqEndChain(ctx, p, targetExpr, c.info, c.kind, c.dist);
      if (r) return r;
    }
    return null;
  }

  /* ---------------- 🧬 使用 gkd 自生成的 selfrule ---------------- */

  let _cbWrite = { seq: 0, text: null };
  (function installClipboardSpy() {
    const clip = navigator.clipboard;
    if (!clip || typeof clip.writeText !== 'function') return;
    const orig = clip.writeText.bind(clip);
    clip.writeText = function (text) {
      _cbWrite = { seq: _cbWrite.seq + 1, text: String(text) };
      return orig(text);
    };
  })();

  function findSelfRuleBtn() {
    const sel = getSelectedNodeEl();
    const nodeId = sel?.dataset?.nodeId ?? null;
    const tables = [...document.querySelectorAll(SEL.table)];
    const pick = (tb) => {
      for (const s of SEL.selfRuleBtnInTable) {
        const b = tb.querySelector(s);
        if (b) return b;
      }
      return null;
    };
    if (nodeId != null) {
      for (const tb of tables) {
        const p = parseTable(tb);
        if (p && String(p._id) === String(nodeId)) {
          const btn = pick(tb);
          if (btn) return btn;
        }
      }
    }
    for (const tb of tables) {
      const btn = pick(tb);
      if (btn) return btn;
    }
    return null;
  }

  async function getSelfRuleMatches() {
    const btn = findSelfRuleBtn();
    if (!btn) {
      toast('❌ 未找到属性表里的规则生成按钮（button.n-button），回退默认生成', 'err');
      return null;
    }
    btn.click();
    const t0 = Date.now();
    while (Date.now() - t0 < 1000) {
      if (_cbWrite.text) return _cbWrite.text;
      await new Promise((r) => setTimeout(r, 100));
    }
    toast('❌ 截获 selfrule 失败，回退默认生成', 'err');
    return null;
  }

  /* ---------------- 生成 matches ---------------- */

  async function buildMatches(p) {
    const parts = [];

    let shortName = '';
    if (p.name && !fastQueryOn) {
      const tail = String(p.name).split('.').pop();
      if (IDENT_RE.test(tail)) {
        shortName = tail;
      } else {
        parts.push(`[name="${esc(p.name)}"]`);
      }
    }

    if (p.vid) parts.push(`[vid="${esc(p.vid)}"]`);
    else if (p.id) parts.push(`[id="${esc(p.id)}"]`);
    if (p.text != null) parts.push(buildMatchExpr('text', p.text, matchMode.text));
    if (p.desc != null) parts.push(buildMatchExpr('desc', p.desc, matchMode.desc));

    const hasRealDistinction = !!(
      p.vid || p.id ||
      (p.text && String(p.text) !== '') ||
      (p.desc && String(p.desc) !== '')
    );

    const base = (shortName ? shortName : '') + parts.join('');

    // 弱目标表达式：节点名 + visibleToUser + index + 空串约束（+ 📐 几何约束）
    const weakExpr = () => {
      let s = '';
      if (p.name) {
        const t = String(p.name).split('.').pop();
        if (IDENT_RE.test(t)) s = t;
      }
      const extra = [];
      if (p.visibleToUser === true) extra.push('[visibleToUser=true]');
      if (typeof p.index === 'number') extra.push(`[index=${p.index}]`);
      if (p.text === '') extra.push('[text=""]');
      if (p.desc === '') extra.push('[desc=""]');

      let geoAdded = false;
      if (geoOn && hasSameNameSibling()) {
        if (typeof p.width === 'number') { extra.push(`[width=${p.width}]`); geoAdded = true; }
        if (typeof p.height === 'number') { extra.push(`[height=${p.height}]`); geoAdded = true; }
        if (typeof p.width !== 'number' && typeof p.left === 'number') { extra.push(`[left=${p.left}]`); geoAdded = true; }
        if (typeof p.height !== 'number' && typeof p.top === 'number') { extra.push(`[top=${p.top}]`); geoAdded = true; }
        if (geoAdded) {
          console.info('[GKD规则生成器] 检测到同名兄弟歧义，已附加几何约束（width/height 优先，left/top 仅兜底）；几何值随设备分辨率/旋转变化，跨设备使用请手动删改');
        }
      }

      if (p.visibleToUser === false) {
        console.warn('[GKD规则生成器] 目标节点 visibleToUser=false（快照中不可见），已省略该约束；若规则不触发请改用 clickNode 或重新截图');
      }

      return s + extra.join('');
    };

    const targetExpr = hasRealDistinction ? base : weakExpr();

    // ⚡ fastQuery 开启且目标不可快速查询时：反转链路（@目标在前、fq 锚点收尾）
    if (fastQueryOn && !isTargetFqEligible(p)) {
      const fqEnd = await tryApplyFqEnd(targetExpr, p);
      if (fqEnd) return fqEnd;
      if (!anchorState) {
        console.warn('[GKD规则生成器] fastQuery 开启但目标不可快速查询，且未找到可收尾的快速查询锚点，回退「目标在末尾」结构（fastQuery 将被静默忽略）');
      }
    }

    // 📍 固定初始锚点优先
    if (anchorState) {
      const fixed = await tryApplyFixedAnchor(targetExpr, p, hasRealDistinction);
      if (fixed) return fixed;
      console.warn('[GKD规则生成器] 📍 固定锚点链路生成失败，回退默认生成逻辑');
    }

    // 🔀 关系锚点
    if (relationMode !== 'off') {
      const rel = await tryApplyRelation(targetExpr, p, hasRealDistinction);
      if (rel) return rel;
    }

    if (!hasRealDistinction) return weakExpr();
    return base;
  }

  /* ---------------- 获取 activityIds ---------------- */

  function getActivityId() {
    const grabTexts = (root) =>
      [...root.children].map((d) => d.innerText.trim()).filter(Boolean);

    let texts = [...document.querySelectorAll(SEL.codeBlock)]
      .map((d) => d.innerText.trim()).filter(Boolean);

    if (!texts.length) {
      const box = document.querySelector(SEL.topBarWrap);
      if (box) texts = grabTexts(box);
    }

    let act = texts.find((t) => /^\.[\w$]+(\.[\w$]+)+$/.test(t));
    if (act) return act;
    act = texts.find((t) => /^[a-z][\w]*(\.[\w]+)*\.[A-Z][\w$]*$/.test(t));
    if (act) return act;
    return texts.find((t) => /^[a-z]+(\.[a-z0-9_]+){1,}$/.test(t)) || '';
  }

  /* ---------------- 组装规则 JSON ---------------- */

  async function buildRule() {
    const p = readProps();
    if (!p) return null;
    const activityId = getActivityId();
    const label = p.text || p.desc || (p.name ? p.name.split('.').pop() : '目标控件');

    const matchesExpr =
      (useSelfRule ? (await getSelfRuleMatches()) : null) ?? (await buildMatches(p));

    const M_PH = '__GKD_MATCHES_PH__';
    const useSingle = !matchesExpr.includes("'");
    const patchMatches = (json) =>
      json.replace(`"${M_PH}"`, useSingle ? `'${matchesExpr}'` : JSON.stringify(matchesExpr));

    const ruleItem = {
      key: 0,
      name: `关闭${label}`,
      matches: [M_PH],
    };
    if (activityId) {
      ruleItem.activityIds = [activityId];
    }

    if (ruleOnlyOn) {
      return patchMatches(JSON.stringify(ruleItem, null, 2));
    }

    const rule = {
      key: 0,
      name: `关闭${label}`,
      desc: `关闭${label}`,
      actionMaximum: 1,
    };
    if (fastQueryOn) rule.fastQuery = true;
    rule.rules = [ruleItem];
    return patchMatches(JSON.stringify(rule, null, 2));
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;left:-9999px;top:0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    }
  }

  /* ---------------- 粘贴进编辑框（限定在所在面板内） ---------------- */

  function pasteIntoEditor(text, root) {
    const scope = root || document;
    const ta = scope.querySelector(SEL.editorTextarea);
    if (!ta) return { ok: false, reason: 'not-found' };

    const start = ta.selectionStart ?? 0;
    const end = ta.selectionEnd ?? 0;
    const cur = ta.value;
    let newText;
    let caretPos;

    if (cur.trim() === '') {
      newText = text;
      caretPos = text.length;
    } else if (start !== end) {
      newText = cur.slice(0, start) + text + cur.slice(end);
      caretPos = start + text.length;
    } else {
      const pos = Math.min(start, cur.length);
      newText = cur.slice(0, pos) + text + cur.slice(pos);
      caretPos = pos;
    }

    const proto = Object.getPrototypeOf(ta);
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && desc.set) {
      desc.set.call(ta, newText);
    } else {
      ta.value = newText;
    }
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.dispatchEvent(new Event('change', { bubbles: true }));
    ta.focus();
    ta.setSelectionRange(caretPos, caretPos);
    return { ok: true, replaced: cur.trim() !== '' };
  }

  /* ---------------- toast ---------------- */

  function toast(msg, type = 'ok') {
    const bg = type === 'ok' ? '#18a058' : type === 'warn' ? '#f0a020' : '#d03050';
    const t = document.createElement('div');
    t.textContent = msg;
    t.style.cssText = [
      'position:fixed',
      'z-index:9999999',
      'left:50%',
      'top:20px',
      'transform:translateX(-50%)',
      'padding:8px 16px',
      `background:${bg}`,
      'color:#fff',
      'border-radius:4px',
      'font-size:13px',
      'box-shadow:0 2px 8px rgba(0,0,0,.2)',
      'transition:opacity .3s',
      'pointer-events:none',
    ].join(';');
    document.body.appendChild(t);
    setTimeout(() => { t.style.opacity = '0'; }, 1500);
    setTimeout(() => t.remove(), 1900);
  }

  /* ---------------- 🔱 模式切换菜单 ---------------- */

  function removeMenu() {
    document.getElementById('gkd-mode-menu')?.remove();
  }

  function menuSectionLabel(text) {
    const section = document.createElement('div');
    section.style.cssText = 'padding:4px 10px 2px;font-size:11px;color:#888;border-bottom:none;';
    section.textContent = text;
    return section;
  }

  function menuToggleRow(labelText, isOn, onText, offText, onToggle) {
    const row = document.createElement('div');
    row.style.cssText = [
      'display:flex',
      'justify-content:space-between',
      'align-items:center',
      'padding:6px 10px',
      'border-radius:4px',
      'cursor:pointer',
    ].join(';');
    row.innerHTML = `
      <span style="font-weight:600;">${labelText}</span>
      <span style="font-size:12px;color:${isOn ? '#18a058' : '#999'};">
        ${isOn ? onText : offText}
      </span>`;
    row.addEventListener('mouseenter', () => { row.style.background = '#f3f3f5'; });
    row.addEventListener('mouseleave', () => { row.style.background = 'transparent'; });
    row.addEventListener('click', (e) => {
      e.stopPropagation();
      onToggle();
    });
    return row;
  }

  function menuOptionRow(selected, labelText, tipText, onSelect) {
    const item = document.createElement('div');
    item.style.cssText = [
      'padding:6px 10px',
      'border-radius:4px',
      'cursor:pointer',
      'display:flex',
      'justify-content:space-between',
      'align-items:center',
    ].join(';');
    if (selected) {
      item.style.background = '#18a058';
      item.style.color = '#fff';
      item.style.fontWeight = '600';
    } else {
      item.addEventListener('mouseenter', () => { item.style.background = '#f3f3f5'; });
      item.addEventListener('mouseleave', () => { item.style.background = 'transparent'; });
    }
    const left = document.createElement('span');
    left.textContent = labelText;
    const right = document.createElement('span');
    right.textContent = tipText;
    right.style.cssText = selected ? 'font-size:11px;opacity:.85;' : 'font-size:11px;color:#999;';
    item.appendChild(left);
    item.appendChild(right);
    item.addEventListener('click', (e) => {
      e.stopPropagation();
      onSelect();
    });
    return item;
  }

  function buildModeMenu(anchor) {
    removeMenu();
    const menu = document.createElement('div');
    menu.id = 'gkd-mode-menu';
    menu.style.cssText = [
      'position:fixed',
      'z-index:9999998',
      'min-width:230px',
      'max-height:calc(100vh - 16px)',
      'overflow-y:auto',
      'overflow-x:hidden',
      'background:#fff',
      'border:1px solid #e0e0e6',
      'border-radius:6px',
      'box-shadow:0 4px 16px rgba(0,0,0,.15)',
      'padding:4px',
      'font-size:13px',
      'color:#333',
    ].join(';');

    const title = document.createElement('div');
    title.textContent = '规则生成器设置';
    title.style.cssText = 'padding:6px 10px;font-weight:600;color:#666;font-size:12px;border-bottom:1px solid #eee;margin-bottom:4px;';
    menu.appendChild(title);

    menu.appendChild(menuSectionLabel('生成内容'));

    menu.appendChild(menuToggleRow(
      '⚡ fastQuery', fastQueryOn,
      '✅ 开启（可查目标不写节点名）', '⛔ 关闭（一律写节点名）',
      () => {
        fastQueryOn = !fastQueryOn;
        saveMode();
        toast(fastQueryOn
          ? '✅ fastQuery 开启：可快速查询的目标不写节点名；目标不可查时自动反转链路（@目标在前、fq 锚点收尾；📍 已设置时优先用 📍，跨树链亦可反转）'
          : '✅ fastQuery 关闭：不含 fastQuery，所有目标写节点名');
        removeMenu();
        updateModeBtnTitle();
        refreshAll();
      }
    ));

    menu.appendChild(menuToggleRow(
      '🧩 仅生成 rule 项', ruleOnlyOn,
      '✅ 开启（只输出 rules[0]）', '⛔ 关闭（完整规则组）',
      () => {
        ruleOnlyOn = !ruleOnlyOn;
        saveMode();
        toast(ruleOnlyOn
          ? '✅ 仅生成 rule 项：输出内层规则对象（key/name/matches/activityIds）'
          : '✅ 完整规则组：输出含 actionMaximum/fastQuery/rules 的完整对象');
        removeMenu();
        updateModeBtnTitle();
        refreshAll();
      }
    ));

    menu.appendChild(menuToggleRow(
      '🧬 使用 gkd 自生成 selfrule', useSelfRule,
      '✅ 开启（matches 用属性表按钮生成的规则）', '⛔ 关闭（由本工具生成）',
      () => {
        useSelfRule = !useSelfRule;
        saveMode();
        updateSelfRuleBtnVisual();
        toast(useSelfRule
          ? '✅ 已开启：🔆/🔰 的 matches 将通过点击属性表按钮截获 gkd 自生成的 selfrule（不经过 🔀/📍；截获失败自动回退本工具生成）'
          : '✅ 已关闭：matches 恢复由本工具生成');
        removeMenu();
        updateModeBtnTitle();
        refreshAll();
      }
    ));

    menu.appendChild(menuToggleRow(
      '📐 弱目标几何约束', geoOn,
      '✅ 开启（仅同名兄弟歧义时加 w/h）', '⛔ 关闭（精简，只 index 兜底）',
      () => {
        geoOn = !geoOn;
        saveMode();
        toast(geoOn
          ? '✅ 几何约束开启：仅当弱目标存在同名兄弟时追加 width/height（缺失才回退 left/top），保持精简'
          : '✅ 几何约束关闭：弱目标仅 节点名+visibleToUser+index+空串约束，最精简');
        removeMenu();
        updateModeBtnTitle();
        refreshAll();
      }
    ));

    const sep1 = document.createElement('div');
    sep1.style.cssText = 'border-bottom:1px solid #eee;margin:4px 0;';
    menu.appendChild(sep1);

    menu.appendChild(menuSectionLabel('🔀 关系选择器锚点（目标恒在末尾）'));
    RELATION_MODES.forEach((m) => {
      menu.appendChild(menuOptionRow(
        relationMode === m.key, m.label, m.tip,
        () => {
          relationMode = m.key;
          saveMode();
          removeMenu();
          updateModeBtnTitle();
          toast(`✅ 关系锚点切换为 ${m.label}`);
        }
      ));
    });

    const sep2 = document.createElement('div');
    sep2.style.cssText = 'border-bottom:1px solid #eee;margin:4px 0;';
    menu.appendChild(sep2);

    ['text', 'desc'].forEach((attr) => {
      menu.appendChild(menuSectionLabel(attr === 'text' ? 'text 匹配模式' : 'desc 匹配模式'));
      MODES.forEach((m) => {
        menu.appendChild(menuOptionRow(
          matchMode[attr] === m.key, m.label, m.tip,
          () => {
            matchMode[attr] = m.key;
            saveMode();
            removeMenu();
            updateModeBtnTitle();
            toast(`✅ ${attr} 切换为 ${m.label}`);
          }
        ));
      });
    });

    const rect = anchor.getBoundingClientRect();
    document.body.appendChild(menu);
    const mrect = menu.getBoundingClientRect();
    let left = rect.right + 6;
    let top = rect.top;
    if (left + mrect.width > window.innerWidth - 8) left = rect.left - mrect.width - 6;
    if (top + mrect.height > window.innerHeight - 8) top = Math.max(8, window.innerHeight - mrect.height - 8);
    menu.style.left = Math.max(8, left) + 'px';
    menu.style.top = top + 'px';
  }

  function updateModeBtnTitle() {
    const btn = document.getElementById(BTN_MODE_ID);
    if (!btn) return;
    const t = MODES.find(m => m.key === matchMode.text);
    const d = MODES.find(m => m.key === matchMode.desc);
    const r = RELATION_MODES.find(m => m.key === relationMode);
    btn.title = `生成器设置（点击切换）\ntext: ${t.label} — ${t.tip}\ndesc: ${d.label} — ${d.tip}\nfastQuery: ${fastQueryOn ? '开启（可查目标不写节点名；目标不可查时 @目标在前、fq 锚点收尾）' : '关闭（写节点名）'}\n仅生成 rule 项: ${ruleOnlyOn ? '开启（只输出 rules[0]）' : '关闭（完整规则组）'}\nselfrule: ${useSelfRule ? '开启（matches 直接用 gkd 自生成规则）' : '关闭'}\n弱目标几何约束: ${geoOn ? '开启（仅同名兄弟歧义时加 width/height）' : '关闭（精简）'}\n关系锚点: ${r.label} — ${r.tip}\n📍 初始锚点: ${anchorState ? `已设置（${anchorState.tail || anchorState.name || anchorState.nodeId}）` : '未设置（点击左侧树节点后按 📍 固定）'}`;
  }

  /* ---------------- 💭 教程面板 ---------------- */

  function removeHelp() {
    document.getElementById('gkd-help-panel')?.remove();
    document.getElementById('gkd-help-mask')?.remove();
  }

  function buildHelpPanel() {
    removeHelp();

    const CFG = {
      panelMaxWidth: 1100,
      vwPercent: 94,
      panelMaxHeightVh: 92,
      panelTopVh: 4,
      fsTitle: 24,
      fsHead: 21,
      fsBody: 18,
      fsCode: 16,
      fsTable: 17,
      fsFootnote: 16,
      fsLink: 16,
      fsCloseBtn: 17,
      lhBody: 1.8,
      lhPre: 1.7,
    };

    const mask = document.createElement('div');
    mask.id = 'gkd-help-mask';
    mask.style.cssText = ['position:fixed', 'inset:0', 'background:rgba(0,0,0,.35)', 'z-index:9999990'].join(';');
    mask.addEventListener('click', removeHelp);
    document.body.appendChild(mask);

    const panel = document.createElement('div');
    panel.id = 'gkd-help-panel';
    panel.style.cssText = [
      'position:fixed',
      'z-index:9999991',
      `top:${CFG.panelTopVh}vh`,
      'left:50%',
      'transform:translateX(-50%)',
      `width:min(${CFG.panelMaxWidth}px,${CFG.vwPercent}vw)`,
      `max-height:${CFG.panelMaxHeightVh}vh`,
      'background:#fff',
      'border-radius:10px',
      'box-shadow:0 8px 32px rgba(0,0,0,.28)',
      'display:flex',
      'flex-direction:column',
      'font-family:system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif',
    ].join(';');

    const head = document.createElement('div');
    head.style.cssText = ['padding:16px 20px', 'border-bottom:1px solid #eee', 'display:flex', 'align-items:center', 'justify-content:space-between', 'flex:none'].join(';');
    head.innerHTML = `
      <div style="font-weight:600;font-size:${CFG.fsTitle}px;color:#333;">📖 GKD 选择器 · 匹配符与参数教程</div>
      <div style="display:flex;gap:14px;align-items:center;">
        <a href="https://gkd.li/guide/selector" target="_blank" rel="noopener" style="font-size:${CFG.fsLink}px;color:#2080F0;text-decoration:none;">官方文档 ↗</a>
        <button id="gkd-help-close" style="border:none;background:#f3f3f5;border-radius:4px;padding:5px 12px;cursor:pointer;font-size:${CFG.fsCloseBtn}px;">✕ 关闭</button>
      </div>
    `;
    panel.appendChild(head);
    head.querySelector('#gkd-help-close').addEventListener('click', removeHelp);

    const body = document.createElement('div');
    body.style.cssText = [
      'padding:16px 22px',
      'overflow:auto',
      'flex:1',
      'min-height:0',
      `font-size:${CFG.fsBody}px`,
      `line-height:${CFG.lhBody}`,
      'color:#333',
    ].join(';');

    const codeStyle = `background:#f6f6f8;padding:2px 7px;border-radius:3px;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:${CFG.fsCode}px;color:#c7254e;`;
    const preStyle = `background:#f6f6f8;padding:10px 14px;border-radius:6px;overflow-x:auto;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:${CFG.fsCode}px;line-height:${CFG.lhPre};margin:8px 0 12px;white-space:pre;`;
    const hStyle = `margin:22px 0 10px;font-size:${CFG.fsHead}px;font-weight:600;color:#18a058;border-bottom:2px solid #18a05833;padding-bottom:5px;`;
    const tblStyle = `width:100%;border-collapse:collapse;margin:8px 0 14px;font-size:${CFG.fsTable}px;`;
    const tdStyle = 'border:1px solid #eee;padding:8px 12px;vertical-align:top;';

    body.innerHTML = `
      <div style="${hStyle}">1️⃣ 选择器基本结构</div>
      <p>一个选择器由 <b>属性选择器</b> 和 <b>关系选择器</b> 交叉组成，开头/末尾必须是属性选择器，属性选择器与关系选择器之间必须用空格隔开：</p>
      <pre style="${preStyle}">@TextView[id='btn_skip'] &lt; LinearLayout &lt; @FrameLayout[parent=null]</pre>
      <p>📌 <code style="${codeStyle}">@</code> 标记"要点击的目标节点"，没有 <code style="${codeStyle}">@</code> 时默认取<b>最后一个</b>属性选择器。节点名可简写：<code style="${codeStyle}">TextView</code> 等价于 <code style="${codeStyle}">[name='TextView' || name$='.TextView']</code>；<code style="${codeStyle}">*</code> 表示任意 name。</p>

      <div style="${hStyle}">2️⃣ 常用操作符（本脚本 🔱 切换的就是这里）</div>
      <table style="${tblStyle}">
        <tr style="background:#fafafc;font-weight:600;"><td style="${tdStyle}">操作符</td><td style="${tdStyle}">名称</td><td style="${tdStyle}">说明</td><td style="${tdStyle}">示例</td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">=</code></td><td style="${tdStyle}">等于</td><td style="${tdStyle}">完全匹配（精确）</td><td style="${tdStyle}"><code style="${codeStyle}">[text='跳过']</code></td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">!=</code></td><td style="${tdStyle}">不等于</td><td style="${tdStyle}">排除</td><td style="${tdStyle}"><code style="${codeStyle}">[text!='取消']</code></td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">^=</code></td><td style="${tdStyle}">startsWith</td><td style="${tdStyle}">以…开头</td><td style="${tdStyle}"><code style="${codeStyle}">[text^='跳过']</code></td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">*=</code></td><td style="${tdStyle}">contains</td><td style="${tdStyle}">包含…（模糊匹配）</td><td style="${tdStyle}"><code style="${codeStyle}">[text*='广告']</code></td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">$=</code></td><td style="${tdStyle}">endsWith</td><td style="${tdStyle}">以…结尾</td><td style="${tdStyle}"><code style="${codeStyle}">[text$='按钮']</code></td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">~=</code></td><td style="${tdStyle}">matches</td><td style="${tdStyle}">正则匹配（Java 正则，需 v1.7.0+）</td><td style="${tdStyle}"><code style="${codeStyle}">[text~='\\d+秒']</code></td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">&gt; &gt;= &lt; &lt;=</code></td><td style="${tdStyle}">数值比较</td><td style="${tdStyle}">仅用于 int 类型</td><td style="${tdStyle}"><code style="${codeStyle}">[depth&gt;3]</code></td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">!^= !*= !$= !~=</code></td><td style="${tdStyle}">取反系列</td><td style="${tdStyle}">不以…开头 / 不包含 / 不以…结尾 / 不匹配正则</td><td style="${tdStyle}"><code style="${codeStyle}">[text!*='关闭']</code></td></tr>
      </table>
      <p>⚠️ 字符串可用 <code style="${codeStyle}">'</code> <code style="${codeStyle}">"</code> <code style="${codeStyle}">\`</code> 三种引号包裹，内部转义用 <code style="${codeStyle}">\\</code>。<code style="${codeStyle}">~=</code> 正则模式一般用反引号写，例如 <code style="${codeStyle}">[text~=\`\\d+秒\`]</code>；除 <code style="${codeStyle}">=</code>/<code style="${codeStyle}">!=</code> 外，属性为 null 时表达式为 false。</p>

      <div style="${hStyle}">3️⃣ 逻辑组合</div>
      <ul style="margin:6px 0 10px 24px;padding:0;">
        <li><b>并列的 [] 等价于 &&</b>：<code style="${codeStyle}">[a=1][b=1]</code> ≡ <code style="${codeStyle}">[a=1&&b=1]</code></li>
        <li><code style="${codeStyle}">||</code> 或、<code style="${codeStyle}">&&</code> 与（优先级更高）、<code style="${codeStyle}">!(...)</code> 取反（感叹号后必须是括号）</li>
      </ul>
      <pre style="${preStyle}">[(text^='欢迎' || text^='你好') && clickable=true]</pre>

      <div style="${hStyle}">4️⃣ 关系选择器（连接多个属性选择器）</div>
      <table style="${tblStyle}">
        <tr style="background:#fafafc;font-weight:600;"><td style="${tdStyle}">符号</td><td style="${tdStyle}">含义</td><td style="${tdStyle}">示例</td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">&gt;</code></td><td style="${tdStyle}">A 是 B 的祖先（&gt;n 表示任意祖先，&gt;3 精确跨 3 代）</td><td style="${tdStyle}"><code style="${codeStyle}">LinearLayout &gt; ImageView</code></td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">&lt;</code></td><td style="${tdStyle}">A 是 B 的直接子节点（<code>&lt;</code> 限首个子节点，<code>&lt;n</code> 任意位置——注意 <code>&lt;n</code> 不跨代，跨代须逐级列出或用 <code>&lt;&lt;n</code>）</td><td style="${tdStyle}"><code style="${codeStyle}">FrameLayout[vid='content'] &lt;n ImageView</code></td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">+</code></td><td style="${tdStyle}">A 是 B 的前置兄弟（+(n) 表示前面第 n 个）</td><td style="${tdStyle}"><code style="${codeStyle}">ViewGroup + LinearLayout[vid='item']</code></td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">-</code></td><td style="${tdStyle}">A 是 B 的后置兄弟（-(n) 表示后面第 n 个）</td><td style="${tdStyle}"><code style="${codeStyle}">[vid='cover'] - [vid='title']</code></td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">&lt;&lt;n</code></td><td style="${tdStyle}">A 是 B 的任意层级后代（B 是 A 的祖先）</td><td style="${tdStyle}"><code style="${codeStyle}">@[text='跳过'] &lt;&lt;n [vid='root']</code></td></tr>
      </table>
      <p>支持 <code style="${codeStyle}">&gt;n</code>（任意祖先）、<code style="${codeStyle}">&gt;3</code>（精确跨 3 代）、<code style="${codeStyle}">+(2,4,6)</code> 元组等写法，参考 CSS <code style="${codeStyle}">:nth(an+b)</code>。四种关系的官方语义（以 A 在左、B 在右）：</p>
      <pre style="${preStyle}">A +(an+b) B : A.index = B.index-(an+b) → A 在 B 前面
A -(an+b) B : A.index = B.index+(an+b) → A 在 B 后面
A &gt; B : A 是 B 的祖先
A &lt; B : A 是 B 的直接子节点（且 A.index=0）</pre>
      <p>🔀 本脚本 🔱 菜单的"关系锚点"会自动为目标附加父/兄弟/祖先/后代锚点，生成策略：<b>目标属性选择器恒定在末尾</b>（<code style="${codeStyle}">锚点 +(n) 目标</code> / <code style="${codeStyle}">锚点 -(n) 目标</code> / <code style="${codeStyle}">锚点 &gt; 强中间 &gt;K 目标</code> / <code style="${codeStyle}">锚点 &lt;n·&lt;&lt;n 目标</code>），作为快速查询入口，因此无需 <code style="${codeStyle}">@</code> 标记；锚点属性通过模拟点击读取真实属性表精确归属（vid/desc/text 不再靠猜），读取失败时回退 <code style="${codeStyle}">[vid='x' || text='x' || desc='x']</code> 兜底；含强属性的中间节点保留，仅类名/[childCount] 的弱中间节点折叠为精确深度 <code style="${codeStyle}">&gt;K</code>。</p>
      <p>🔀 <b>跨树追踪锚点</b>（拆分为上/下索引两方向），专治目标及其祖先全无特征、但旁支子树里存在强节点的场景：设目标在 b 的子树中，强节点在 b 的兄 a 的子树（上索引）或弟 c 的子树（下索引）里，生成——</p>
      <pre style="${preStyle}">上索引（兄侧）：[强锚点] &lt;n 弱中间… &lt;n a +(m) 挂载b &gt;K 目标
下索引（弟侧）：[强锚点] &lt;n 弱中间… &lt;n c -(m) 挂载b &gt;K 目标</pre>
      <p>其中 m 为 a/c 与 b 的真实兄弟间隔（中间夹的其它兄弟也计入），上下行代差任意（<code style="${codeStyle}">&lt;n</code> 逐级上行——GKD 无多层 <code style="${codeStyle}">&lt;</code>，不能一个 <code style="${codeStyle}">&lt;n</code> 跨到底 / <code style="${codeStyle}">&gt;K</code> 精确深度下行）；a/b 兄弟关系经点击读取双方 <code style="${codeStyle}">_pid</code>/<code style="${codeStyle}">index</code> 交叉校验，方向不符自动换次优候选；目标恒在末尾，目标自身带 vid/text 时照常享受快速查询，弱目标时 fastQuery 静默回退普通遍历（不报错）。</p>
      <p>📍 <b>「初始锚点」</b>：在左侧树选中任意节点后点击 📍，该节点被高亮（橙色描边）并固定为链路起点，📍 按钮同时变橙色表示锚点已激活；再次点击 📍 取消。设置后用 🔆/🔰 生成规则时<b>优先</b>以它为锚点索引到当前目标——锚点是目标的祖先/后代/兄弟时直接生成对应链；跨树场景则自动在锚点祖先链与目标祖先链之间寻找同深度兄弟节点对，生成 <code style="${codeStyle}">锚点 &lt;n… a ±(m) b &gt;K 目标</code> 追踪链（同样经 _pid/index 交叉校验）。固定锚点意图为全脚本最高优先：即使 fastQuery 开启、且存在更近的可快速查询亲属，也不会自动搜索顶替 📍 锚点；跨树关系的 📍 链在 fastQuery 开启时会先尝试<b>整链反转</b>（@目标在前、锚点收尾当快速查询入口），反转不可行才回退正向链。</p>

      <div style="${hStyle}">5️⃣ 常用节点属性</div>
      <table style="${tblStyle}">
        <tr style="background:#fafafc;font-weight:600;"><td style="${tdStyle}">属性</td><td style="${tdStyle}">类型</td><td style="${tdStyle}">说明</td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">id</code> / <code style="${codeStyle}">vid</code></td><td style="${tdStyle}">string</td><td style="${tdStyle}">完整 view-id / 去掉包名的 view-id，最精准的定位</td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">name</code></td><td style="${tdStyle}">string</td><td style="${tdStyle}">Java 类名，如 <code style="${codeStyle}">android.widget.TextView</code></td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">text</code> / <code style="${codeStyle}">desc</code></td><td style="${tdStyle}">string / null</td><td style="${tdStyle}">文本 / 无障碍描述</td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">clickable</code> / <code style="${codeStyle}">focusable</code> / <code style="${codeStyle}">checkable</code> / <code style="${codeStyle}">checked</code> / <code style="${codeStyle}">editable</code> / <code style="${codeStyle}">visibleToUser</code></td><td style="${tdStyle}">boolean</td><td style="${tdStyle}">常用布尔特征</td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">index</code></td><td style="${tdStyle}">int</td><td style="${tdStyle}">在父节点中的序号（从 0 开始），弱目标兄弟间的主区分手段</td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">depth</code></td><td style="${tdStyle}">int</td><td style="${tdStyle}">树深度，根节点为 0</td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">childCount</code></td><td style="${tdStyle}">int</td><td style="${tdStyle}">子节点个数</td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">left / top / right / bottom / width / height</code></td><td style="${tdStyle}">int</td><td style="${tdStyle}">位置与尺寸（<b>随设备分辨率/旋转变化</b>；📐 开关开启且存在同名兄弟歧义时才按快照实值附加 width/height，缺失才回退 left/top）</td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">parent</code></td><td style="${tdStyle}">node</td><td style="${tdStyle}">父节点，<code style="${codeStyle}">[parent=null]</code> 表示根节点</td></tr>
      </table>

      <div style="${hStyle}">6️⃣ 快速查询</div>
      <p>把规则里 <code style="${codeStyle}">fastQuery</code> 设为 <code style="${codeStyle}">true</code> 后，GKD 可以调用系统 API（findAccessibilityNodeInfosByViewId / ByText）直接查找节点，避免遍历整棵树，速度大幅提升。但要满足：<b>末尾属性选择器的第一个表达式</b>属于下面结构之一：</p>
      <pre style="${preStyle}">[id='abc']  [vid='abc']  [text='abc']  [text^='abc']  [text*='abc']  [text$='abc']</pre>
      <p>用 <code style="${codeStyle}">||</code> 连接上述结构也算符合。如果末尾选择器不符合这些格式，fastQuery 会被忽略（自动回退普通遍历，不会报错）。另外 vid/id/text 表达式必须放在 <code style="${codeStyle}">[]</code> 内<b>第一个</b>位置：<code style="${codeStyle}">C[id='x'][childCount=2]</code> ✅、<code style="${codeStyle}">C[childCount=2][id='x']</code> ❎。此外 <code style="${codeStyle}">&lt;&lt;n</code> 链条支持分段快速查询（如 <code style="${codeStyle}">C[id='x'] &lt;&lt;n D</code> 会先快速查 C 再在其子树内搜 D）。注意：快速查询资格只取决于末尾属性选择器，与 <code style="${codeStyle}">@</code> 标记在哪无关——<code style="${codeStyle}">@CheckBox &lt;&lt;n [vid='ll']</code> 照样触发快速查询。</p>
      <p>⚡ <b>fastQuery 开启时目标不再强制放末尾</b>。开启 fastQuery 且目标自身不可快速查询（弱目标 / 仅 desc / text 正则模式）时，本工具会自动<b>反转链路</b>：<code style="${codeStyle}">@目标</code> 放在前，以可快速查询的节点收尾（不写节点名，首表达式只用上面 6 种类型），末位选择器即快速查询入口。收尾锚点的选取顺序：<b>未设置 📍 时</b>——自动的最近祖先 → 最近后代 → 最近前/后兄弟；<b>已设置 📍 时</b>——若 📍 锚点是目标的祖先/后代/兄弟且含可查属性，用它收尾；若 📍 锚点是跨树关系，先尝试把 📍 跨树链<b>整链反转</b>（<code style="${codeStyle}">锚点 &lt;n… a ±(m) b &gt;K 目标</code> ⇄ <code style="${codeStyle}">@目标 &lt;n… b ∓(m) a &gt;… [锚点]</code>，关系符逐段互换、末位与锚点间以 <code style="${codeStyle}">&gt;</code> 连接），锚点自身含 vid/text/id 时即可兼得 fastQuery 与 📍 意图；反转不可行才回退正向链（目标收尾，fastQuery 静默忽略）。<b>任何已设 📍 的场景都不会自动搜索顶替</b>。祖先链精确逐级 <code style="${codeStyle}">&lt;n</code>（断链退化为 <code style="${codeStyle}">&lt;&lt;n</code>），后代深层退化为 <code style="${codeStyle}">&gt;n</code>，兄弟用 <code style="${codeStyle}">±(n)</code> 并经属性表 index 复核方向与间隔。</p>
      <p>💡 本脚本的 🔱 菜单"生成内容"分组里有四个开关：<b>⚡ fastQuery</b>——开启时规则组输出 <code style="${codeStyle}">"fastQuery": true</code>，可快速查询的目标不写节点名，目标不可查时自动反转链路（见上）；关闭时不输出 fastQuery，所有目标写节点名简写。<b>🧩 仅生成 rule 项</b>——开启时只输出内层规则对象（key/name/matches/activityIds），适合直接粘进已有规则的 rules 数组；关闭时输出含 actionMaximum/fastQuery/rules 的完整规则组。<b>🧬 使用 gkd 自生成 selfrule</b>（默认关，面板内 🧬 按钮可快速开关，开启时绿色高亮）——开启后 🔆/🔰 生成规则时自动点击属性表里的规则生成按钮，经永久剪贴板探针截获 gkd 写入剪贴板的 selfrule 文本直接用作 matches（不经过 🔀/📍/fastQuery 链路构建）；截获失败自动回退本工具默认生成。<b>📐 弱目标几何约束</b>（默认关）——开启后仅当弱目标存在<b>同名兄弟</b>时追加 <code style="${codeStyle}">[width=..][height=..]</code>，w/h 缺失才回退 left/top。🔀 所有关系锚点模式（含跨树上/下索引）与 📍 固定锚点均把目标放在末尾（fastQuery 反转链路时除外）。</p>

      <div style="${hStyle}">7️⃣ 实战小技巧</div>
      <ul style="margin:6px 0 10px 24px;padding:0;">
        <li>广告"关闭"按钮文字常变化 → 用 <code style="${codeStyle}">[text*='关闭']</code> 或 <code style="${codeStyle}">[text~='关闭(广告|弹窗)?']</code></li>
        <li>"跳过 X 秒"按钮 → 用 <code style="${codeStyle}">[text~='跳过\\\\s*\\\\d+']</code> 而不是精确匹配</li>
        <li>节点没有可用属性 → 用父/祖先关系+位置兜底：<code style="${codeStyle}">[vid='ad_root'] &gt; ImageView[index=2]</code>；若全链无特征但旁支子树里有强节点，用 🔱 菜单的 🔀 跨树上/下索引锚点自动生成追踪链，或先选中旁支强节点按 📍 固定为初始锚点再选中目标生成（fq 开启时若锚点含 vid/text/id，还会自动反转成 fq 收尾）；嫌手工配置麻烦可开 🧬 selfrule，直接用 gkd 官方生成的选择器</li>
        <li>目标不可快速查询但附近有 vid/text 节点 → 开着 fastQuery 直接生成即可（未设 📍 时），会自动把该邻居放到末尾当快速查询入口（<code style="${codeStyle}">@目标 &lt;n [vid='x']</code> 之类）；但若已设 📍 锚点，生成结果以 📍 为准</li>
        <li>规则越精确越好，避免全局用 <code style="${codeStyle}">[text*='x']</code> 导致误点</li>
      </ul>

      <div style="${hStyle}">8️⃣ action 点击类型</div>
      <p>规则命中节点后执行什么操作由 <code style="${codeStyle}">action</code> 字段决定。不写 <code style="${codeStyle}">action</code> 时默认 <code style="${codeStyle}">click</code>；<b>写了 <code style="${codeStyle}">position</code> 时默认变为 <code style="${codeStyle}">clickCenter</code>，写了 <code style="${codeStyle}">swipeArg</code> 时默认变为 <code style="${codeStyle}">swipe</code></b>。全部取值如下：</p>
      <table style="${tblStyle}">
        <tr style="background:#fafafc;font-weight:600;"><td style="${tdStyle}">action 值</td><td style="${tdStyle}">含义</td><td style="${tdStyle}">前提 / 注意</td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">click</code>（默认）</td><td style="${tdStyle}">智能点击：目标节点 <code style="${codeStyle}">clickable=true</code> 时用 clickNode，反之用 clickCenter；clickNode 未被应用接收时自动回退 clickCenter</td><td style="${tdStyle}">无特殊前提，首选值</td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">clickNode</code></td><td style="${tdStyle}">直接向系统派发无障碍<b>节点点击</b>事件，节点在屏幕外或被遮挡也能命中</td><td style="${tdStyle}">目标必须 <code style="${codeStyle}">clickable=true</code>，否则应用通常不响应；极少数应用显示接收但不响应，此时改用 clickCenter</td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">clickCenter</code></td><td style="${tdStyle}">计算节点中心坐标后派发<b>屏幕点击</b>事件；可配合 <code style="${codeStyle}">position</code> 自定义落点</td><td style="${tdStyle}">坐标在屏幕外时视为未匹配；节点被遮挡时会点到最上层节点（可能不是目标）</td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">back</code></td><td style="${tdStyle}">向系统发送返回键事件，相当于按下返回键</td><td style="${tdStyle}">不依赖目标节点本身，命中即返回</td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">longClick</code></td><td style="${tdStyle}">智能长按：目标 <code style="${codeStyle}">longClickable=true</code> 时用 longClickNode，反之 longClickCenter</td><td style="${tdStyle}">长按时长 400 毫秒</td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">longClickNode</code></td><td style="${tdStyle}">向系统派发无障碍节点长按事件，与 clickNode 类似</td><td style="${tdStyle}">目标需 <code style="${codeStyle}">longClickable=true</code></td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">longClickCenter</code></td><td style="${tdStyle}">与 clickCenter 类似，计算坐标后长按屏幕</td><td style="${tdStyle}">长按时长 400 毫秒，同样可配 position</td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">swipe</code></td><td style="${tdStyle}">向系统发送滑动事件，滑动参数由 <code style="${codeStyle}">swipeArg</code> 定义</td><td style="${tdStyle}">需同时写 swipeArg（写了 swipeArg 时 action 默认即 swipe）</td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">none</code></td><td style="${tdStyle}">什么都不做，仅作匹配标记</td><td style="${tdStyle}">常用于 preKeys 链式规则的"前一步触发标记"，不产生任何点击</td></tr>
      </table>
      <p>典型选择策略：<b>能点进节点就 <code style="${codeStyle}">clickNode</code></b>（不受遮挡/屏幕外影响，最稳）；<b>节点不可点但热区在其范围内（或用 position 偏移到热区）就 <code style="${codeStyle}">clickCenter</code></b>；<b>不需要点任何东西、只做流程标记就 <code style="${codeStyle}">none</code></b>。示例：</p>
      <pre style="${preStyle}">{
  matches: '[vid="ad_container"]',
  action: 'clickCenter',
  position: { right: 'width*0.1', top: 'height*0.1' },  // 点容器右上角的关闭热区
}</pre>

      <div style="${hStyle}">9️⃣ position 自定义点击位置</div>
      <p><code style="${codeStyle}">position</code> 是一个对象，用来描述自定义点击位置，<b>坐标相对目标节点（不是相对屏幕）</b>，仅在 <code style="${codeStyle}">clickCenter</code>/<code style="${codeStyle}">longClickCenter</code> 时生效；不写 position 时默认点击节点中心。定位属性共 6 个，须<b>水平、垂直各选一个</b>组合使用：</p>
      <table style="${tblStyle}">
        <tr style="background:#fafafc;font-weight:600;"><td style="${tdStyle}">属性</td><td style="${tdStyle}">参照物</td><td style="${tdStyle}">说明</td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">left</code></td><td style="${tdStyle}">目标节点左边</td><td style="${tdStyle}">距左边的距离，方向为边→中心；负数表示反方向（可点到节点外部）</td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">right</code></td><td style="${tdStyle}">目标节点右边</td><td style="${tdStyle}">距右边的距离，方向为边→中心，负数同理</td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">top</code> / <code style="${codeStyle}">bottom</code></td><td style="${tdStyle}">目标节点上边 / 下边</td><td style="${tdStyle}">距上/下边的距离，方向为边→中心，负数同理</td></tr>
        <tr><td style="${tdStyle}"><code style="${codeStyle}">x</code> / <code style="${codeStyle}">y</code></td><td style="${tdStyle}">屏幕左侧 / 顶部</td><td style="${tdStyle}">距屏幕左/上的距离；小窗或分屏时坐标相对整块屏幕，可能点到应用窗口外</td></tr>
      </table>
      <p>合法组合为 <code style="${codeStyle}">left/right/x</code> 三选一 + <code style="${codeStyle}">top/bottom/y</code> 三选一。值支持数字或字符串（<code style="${codeStyle}">2.5</code> 等价 <code style="${codeStyle}">'2.5'</code>）；字符串还支持数学计算表达式，可直接引用快照属性面板上目标节点的 <code style="${codeStyle}">left/top/right/bottom/width/height</code> 六个属性，以及三个额外变量：<code style="${codeStyle}">random</code>（0-1 随机数，同一表达式内是固定值，所以 <code style="${codeStyle}">'random-random'=0</code>）、<code style="${codeStyle}">screenWidth</code>、<code style="${codeStyle}">screenHeight</code>（实时屏幕宽高，屏幕旋转时跟随变化）。官方四个示例：</p>
      <pre style="${preStyle}">// 点击目标节点的中心（即不写 position 的默认行为）
{ left: 'width/2', top: 'height/2' }

// 点击目标节点的左上顶点
{ left: 0, top: 0 }

// 点击目标节点的右上区域（广告卡片右上角"X"的典型写法）
{ right: 'width*0.1352', top: 'width*0.0852' }

// 点击屏幕中心（脱离目标节点，用 x/y）
{ x: 'screenWidth/2', y: 'screenHeight/2' }</pre>
      <p>💡 与本工具的联动：生成器命中的常是大容器（如 <code style="${codeStyle}">[vid='ad_root']</code>），而真正的关闭按钮往往在容器的某个角落且本身无特征——此时不必费力选择更深的子节点，直接在 rules 项里追加 <code style="${codeStyle}">action: 'clickCenter'</code> + <code style="${codeStyle}">position: { right: 'width*0.1', top: 'height*0.1' }</code>（按快照里关闭按钮的实际相对位置调整系数）即可命中角落热区。另一类场景是目标卡片 <code style="${codeStyle}">clickable=false</code>、热区在内部子节点上，用 position 精确点热区可绕过不可点限制。本工具新增的 <b>📏 position 生成器</b>（按钮在左侧工具栏 🔱 下方和各面板 🔆 🔰 中间）就是干这个的：点开 📏 出现小面板，把光标移到快照大图目标点上单击，即自动读取悬浮层右下角的归一化坐标（xper/yper）生成 <code style="${codeStyle}">"action": 'clickCenter', "position": { left: 'width*xper', bottom: 'height*yper' }</code> 片段，🖋 复制或 📝 直粘进规则编辑框（已有文本时自动插到 "activityIds" 行之前，夹在 matches 与 activityIds 中间）。</p>

      <div style="margin-top:16px;padding:12px 16px;background:#f6ffed;border:1px solid #b7eb8f;border-radius:6px;font-size:${CFG.fsFootnote}px;color:#555;">
        📌 以上内容整理自
        <a href="https://gkd.li/guide/selector" target="_blank" style="color:#2080F0;">gkd.li/guide/selector</a>、
        <a href="https://gkd.li/guide/optimize" target="_blank" style="color:#2080F0;">gkd.li/guide/optimize</a>、
        <a href="https://gkd.li/guide/example" target="_blank" style="color:#2080F0;">gkd.li/guide/example</a>、
        <a href="https://gkd.li/api/interfaces/RawRuleProps.html" target="_blank" style="color:#2080F0;">RawRuleProps（action 定义）</a>、
        <a href="https://gkd.li/api/type-aliases/Position.html" target="_blank" style="color:#2080F0;">Position 类型说明</a>，
        完整语法以官方文档为准。
      </div>
    `;
    panel.appendChild(body);
    document.body.appendChild(panel);
  }

  /* ---------------- 📏 position 生成器 ---------------- */

  const GEO_PANEL_ID = 'gkd-geo-panel';
  let positionText = '';
  let geoDocClickHandler = null;

  function removeGeoPanel() {
    document.getElementById(GEO_PANEL_ID)?.remove();
    if (geoDocClickHandler) {
      document.removeEventListener('click', geoDocClickHandler, true);
      geoDocClickHandler = null;
    }
  }

  function findScreenshotImg() {
    for (const s of SEL.screenshotImg) {
      const el = document.querySelector(s);
      if (el) return el;
    }
    return null;
  }

  function readHoverXY() {
    const overlay = document.querySelector(SEL.hoverImg);
    if (!overlay) return null;
    const box = overlay.children[SEL.hoverXYBoxIndex];
    if (!box) return null;
    const xRaw = box.children[SEL.hoverXIndex]?.innerText?.trim() || '';
    const yRaw = box.children[SEL.hoverYIndex]?.innerText?.trim() || '';
    const xper = parseFloat(xRaw.split(',')[0]);
    const yper = parseFloat(yRaw);
    if (!Number.isFinite(xper) || !Number.isFinite(yper)) return null;
    return { xper, yper };
  }

  function buildPosition(xper, yper) {
    return `"action": 'clickCenter',\n"position": { left: 'width*${xper}', bottom: 'height*${yper}' },`;
  }

  function updateGeoPanelContent() {
    const pre = document.querySelector(`#${GEO_PANEL_ID} #gkd-geo-bb`);
    if (!pre) return;
    pre.textContent = positionText || '（尚未选取坐标：把光标移到快照图上的目标点后单击）';
  }

  function pastePositionIntoEditor() {
    if (!positionText) {
      toast('⚠️ 尚未生成 position，请先在快照图上选点', 'warn');
      return;
    }
    const panels = [...document.querySelectorAll(SEL.panel)];
    const target = panels.find(p => p.innerText.includes('规则静态诊断')) ||
                   panels.find(p => p.querySelector(`#${BTN_ID}`));
    if (!target) {
      toast('❌ 未找到含「规则静态诊断」的面板', 'err');
      return;
    }
    const ta = target.querySelector(SEL.editorTextarea);
    if (!ta) {
      toast('❌ 该面板内没有编辑框，请先打开编辑界面', 'err');
      return;
    }
    const cur = ta.value;
    let newText, caretPos;
    if (cur.trim() === '') {
      newText = positionText;
      caretPos = newText.length;
    } else {
      const lines = cur.split('\n');
      const idx = lines.findIndex(l => l.includes('"activityIds"'));
      if (idx >= 0) {
        lines.splice(idx, 0, positionText);
        newText = lines.join('\n');
        let off = 0;
        for (let i = 0; i < idx; i++) off += lines[i].length + 1;
        caretPos = off + positionText.length;
      } else {
        const start = ta.selectionStart ?? 0;
        const end = ta.selectionEnd ?? 0;
        newText = cur.slice(0, start) + positionText + cur.slice(end);
        caretPos = start + positionText.length;
      }
    }
    const proto = Object.getPrototypeOf(ta);
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && desc.set) desc.set.call(ta, newText);
    else ta.value = newText;
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.dispatchEvent(new Event('change', { bubbles: true }));
    ta.focus();
    ta.setSelectionRange(caretPos, caretPos);
    toast('✅ position 已粘贴进编辑框');
  }

  function buildGeoPanel() {
    removeGeoPanel();
    const panel = document.createElement('div');
    panel.id = GEO_PANEL_ID;
    panel.style.cssText = [
      'position:fixed',
      'z-index:9999992',
      'right:16px',
      'top:64px',
      'width:360px',
      'max-width:92vw',
      'background:#fff',
      'border:1px solid #e0e0e6',
      'border-radius:8px',
      'box-shadow:0 4px 16px rgba(0,0,0,.15)',
      'padding:10px 12px',
      'font-size:13px',
      'color:#333',
      'font-family:system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif',
    ].join(';');

    const head = document.createElement('div');
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;';
    const title = document.createElement('span');
    title.textContent = '📏 position 生成器';
    title.style.fontWeight = '600';
    head.appendChild(title);
    const closeBtn = document.createElement('button');
    closeBtn.textContent = '✕';
    closeBtn.style.cssText = 'border:none;background:#f3f3f5;border-radius:4px;padding:2px 8px;cursor:pointer;font-size:13px;';
    closeBtn.addEventListener('click', removeGeoPanel);
    head.appendChild(closeBtn);
    panel.appendChild(head);

    const tip = document.createElement('div');
    tip.style.cssText = 'color:#888;font-size:12px;margin-bottom:6px;';
    tip.textContent = '光标移到快照图目标点上单击，自动读取悬浮层坐标生成 position 片段';
    panel.appendChild(tip);

    const pre = document.createElement('pre');
    pre.id = 'gkd-geo-bb';
    pre.style.cssText = [
      'background:#f6f6f8',
      'border-radius:6px',
      'padding:8px 10px',
      'white-space:pre-wrap',
      'word-break:break-all',
      'margin:0 0 8px',
      'font-family:ui-monospace,SFMono-Regular,Consolas,monospace',
      'font-size:13px',
      'line-height:1.6',
      'min-height:52px',
    ].join(';');
    panel.appendChild(pre);

    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:8px;';
    const mkBtn = (txt, bg, fn) => {
      const b = document.createElement('button');
      b.textContent = txt;
      b.style.cssText = `flex:1;border:none;border-radius:4px;padding:6px 0;cursor:pointer;font-size:13px;color:#fff;background:${bg};`;
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        fn();
      });
      return b;
    };
    row.appendChild(mkBtn('🖋 复制 position', '#18a058', async () => {
      if (!positionText) {
        toast('⚠️ 尚未生成 position，请先在快照图上选点', 'warn');
        return;
      }
      const ok = await copyText(positionText);
      toast(ok ? '✅ position 已复制到剪贴板' : '❌ 复制失败', ok ? 'ok' : 'err');
    }));
    row.appendChild(mkBtn('📝 粘贴到编辑框', '#2080f0', () => pastePositionIntoEditor()));
    panel.appendChild(row);

    document.body.appendChild(panel);
    updateGeoPanelContent();

    geoDocClickHandler = (e) => {
      if (e.target.closest(`#${GEO_PANEL_ID}`)) return;
      const img = findScreenshotImg();
      if (!img) return;
      if (e.target !== img && !img.contains(e.target)) return;
      const xy = readHoverXY();
      if (!xy) {
        toast('❌ 未能读取悬浮层坐标（MiniHoverImg 不存在或数据缺失）', 'err');
        return;
      }
      positionText = buildPosition(xy.xper, xy.yper);
      updateGeoPanelContent();
      toast(`✅ 已生成 position：xper=${xy.xper} yper=${xy.yper}`);
    };
    document.addEventListener('click', geoDocClickHandler, true);
  }

  /* ---------------- 按钮创建 ---------------- */

  function createGeoBtn() {
    const btn = document.createElement('button');
    btn.id = BTN_GEO_ID;
    btn.type = 'button';
    btn.title = '📏 position 生成器：在快照图上选点生成 action/position 片段';
    btn.textContent = '📏';
    styleBtn(btn);
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      updateSelState();
      if (!selReady) {
        toast('⚠️ 请先在左侧快照树中选中一个节点', 'warn');
        return;
      }
      if (document.getElementById(GEO_PANEL_ID)) {
        removeGeoPanel();
        return;
      }
      buildGeoPanel();
    });
    return btn;
  }

  function createAnchorBtn() {
    const btn = document.createElement('button');
    btn.id = BTN_ANCHOR_ID;
    btn.type = 'button';
    btn.title = '📍 设置初始锚点：选中树节点后点击，链式规则将优先从它出发（再次点击取消）';
    btn.textContent = '📍';
    styleBtn(btn);
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      updateSelState();
      if (!selReady) {
        toast('⚠️ 请先在左侧快照树中选中一个节点', 'warn');
        return;
      }
      if (anchorState) {
        anchorState = null;
        applyAnchorHighlight();
        updateAnchorBtnVisual();
        toast('📍 已取消初始锚点');
        return;
      }
      const el = getSelectedNodeEl();
      if (!el || el.dataset.nodeId == null) {
        toast('❌ 无法读取选中节点信息', 'err');
        return;
      }
      const info = nodeToInfo(el);
      const nodes = [...document.querySelectorAll(SEL.treeNode)];
      const i = nodes.indexOf(el);
      const chain = [];
      if (i >= 0) {
        let expect = info.depth - 1;
        for (let j = i - 1; j >= 0 && expect >= 0; j--) {
          const d = treeNodeDepth(nodes[j]);
          if (d === expect) {
            chain.push(nodeToInfo(nodes[j]));
            expect--;
          } else if (d < expect) break;
        }
      }
      anchorState = { ...info, chain };
      applyAnchorHighlight();
      updateAnchorBtnVisual();
      toast(`📍 已设初始锚点：${info.tail || info.name || info.nodeId}（再次点击取消）`);
    });
    return btn;
  }

  function updateSelfRuleBtnVisual() {
    document.querySelectorAll(`#${BTN_SELFRULE_ID}`).forEach((btn) => {
      if (useSelfRule) {
        btn.dataset.activeBg = '#18a058';
        btn.style.background = '#18a058';
        btn.style.color = '#fff';
        btn.title = '🧬 使用 gkd 自生成 selfrule：已开启（matches 用属性表按钮生成的规则，不经过 🔀/📍；点击关闭）';
      } else {
        delete btn.dataset.activeBg;
        btn.style.background = 'transparent';
        btn.style.color = '';
        btn.title = '🧬 使用 gkd 自生成 selfrule：已关闭（matches 由本工具生成；点击开启）';
      }
    });
  }

  function createSelfRuleBtn() {
    const btn = document.createElement('button');
    btn.id = BTN_SELFRULE_ID;
    btn.type = 'button';
    btn.textContent = '🧬';
    styleBtn(btn);
    updateSelfRuleBtnVisual();
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      useSelfRule = !useSelfRule;
      saveMode();
      updateSelfRuleBtnVisual();
      updateModeBtnTitle();
      toast(useSelfRule
        ? '🧬 已开启：🔆/🔰 的 matches 将采用 gkd 自生成的 selfrule（截获失败自动回退）'
        : '🧬 已关闭：matches 恢复由本工具生成');
    });
    return btn;
  }

  function styleBtn(btn) {
    btn.style.cssText = [
      'width:36px',
      'height:36px',
      'border:none',
      'background:transparent',
      'font-size:18px',
      'line-height:1',
      'cursor:pointer',
      'border-radius:4px',
      'opacity:.85',
      'transition:opacity .2s, background .2s',
      'padding:0',
      'flex:none',
      'display:inline-flex',
      'align-items:center',
      'justify-content:center',
      'user-select:none',
      'margin-left:0',
    ].join(';');
    btn.addEventListener('mouseenter', () => {
      if (!btn.disabled) btn.style.background = '#f3f3f5';
    });
    btn.addEventListener('mouseleave', () => {
      btn.style.background = btn.dataset.activeBg || 'transparent';
    });
    return btn;
  }

  function createCopyBtn() {
    const btn = document.createElement('button');
    btn.id = BTN_ID;
    btn.type = 'button';
    btn.title = '生成 GKD 规则并复制到剪贴板';
    btn.textContent = '🔆';
    styleBtn(btn);
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      updateSelState();
      const ruleText = await buildRule();
      if (!ruleText) {
        toast('⚠️ 请先在左侧快照树中选中一个节点', 'warn');
        refreshAll();
        return;
      }
      const ok = await copyText(ruleText);
      toast(ok ? '✅ 规则已复制到剪贴板' : '❌ 复制失败', ok ? 'ok' : 'err');
      console.log('[GKD规则生成器]\n' + ruleText);
    });
    return btn;
  }

  function createPasteBtn() {
    const btn = document.createElement('button');
    btn.id = BTN_PASTE_ID;
    btn.type = 'button';
    btn.title = '生成 GKD 规则并粘贴进本面板内的编辑框';
    btn.textContent = '🔰';
    styleBtn(btn);
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      updateSelState();
      const ruleText = await buildRule();
      if (!ruleText) {
        toast('⚠️ 请先在左侧快照树中选中一个节点', 'warn');
        refreshAll();
        return;
      }
      const panel = btn.closest(SEL.panel);
      if (!panel) {
        toast('❌ 按钮不在任何规则面板内，无法定位编辑框', 'err');
        return;
      }
      const r = pasteIntoEditor(ruleText, panel);
      if (!r.ok) {
        if (r.reason === 'not-found') {
          toast('❌ 当前面板内没有编辑框，请先在该面板打开编辑界面', 'err');
        } else {
          toast('❌ 粘贴失败', 'err');
        }
        return;
      }
      console.log('[GKD规则生成器 → 编辑框]\n' + ruleText);
    });
    return btn;
  }

  function createClearBtn() {
    const btn = document.createElement('button');
    btn.id = BTN_CLEAR_ID;
    btn.type = 'button';
    btn.title = '清空本面板内编辑框的内容';
    btn.textContent = '❌';
    styleBtn(btn);
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const panel = btn.closest(SEL.panel);
      if (!panel) {
        toast('❌ 按钮不在任何规则面板内，无法定位编辑框', 'err');
        return;
      }
      const ta = panel.querySelector(SEL.editorTextarea);
      if (!ta) {
        toast('❌ 当前面板内没有编辑框，请先在该面板打开编辑界面', 'err');
        return;
      }
      if (ta.value.trim() === '') {
        toast('ℹ️ 编辑框已经是空的', 'warn');
        return;
      }
      const proto = Object.getPrototypeOf(ta);
      const desc = Object.getOwnPropertyDescriptor(proto, 'value');
      if (desc && desc.set) {
        desc.set.call(ta, '');
      } else {
        ta.value = '';
      }
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      ta.dispatchEvent(new Event('change', { bubbles: true }));
      ta.focus();
      ta.setSelectionRange(0, 0);
      toast('🗑️ 已清空编辑框内容');
    });
    return btn;
  }

  function createModeBtn() {
    const btn = document.createElement('button');
    btn.id = BTN_MODE_ID;
    btn.type = 'button';
    btn.textContent = '🔱';
    styleBtn(btn);
    updateModeBtnTitle();
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const existing = document.getElementById('gkd-mode-menu');
      if (existing) {
        removeMenu();
        return;
      }
      buildModeMenu(btn);
    });
    return btn;
  }

  function createHelpBtn() {
    const btn = document.createElement('button');
    btn.id = BTN_HELP_ID;
    btn.type = 'button';
    btn.title = '查看 GKD 匹配符与参数教程';
    btn.textContent = '💭';
    styleBtn(btn);
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const existing = document.getElementById('gkd-help-panel');
      if (existing) {
        removeHelp();
        return;
      }
      buildHelpPanel();
    });
    return btn;
  }

  /* ---------------- 按钮状态统一维护 ---------------- */

  function refreshAll() {
    updateSelState(); // 唯一一次读取选中状态

    document.querySelectorAll(`#${BTN_ID}, #${BTN_PASTE_ID}, #${BTN_GEO_ID}, #${BTN_ANCHOR_ID}`).forEach((btn) => {
      btn.disabled = !selReady;
      btn.style.opacity = selReady ? '1' : '.35';
      btn.style.cursor = selReady ? 'pointer' : 'not-allowed';
    });

    updateModeBtnTitle();
    applyAnchorHighlight();
    updateAnchorBtnVisual();
    updateSelfRuleBtnVisual();

    document.querySelectorAll(`#${BTN_CLEAR_ID}`).forEach((btn) => {
      const panel = btn.closest(SEL.panel);
      const hasEditor = !!(panel && panel.querySelector(SEL.editorTextarea));
      btn.disabled = !hasEditor;
      btn.style.opacity = hasEditor ? '1' : '.35';
      btn.style.cursor = hasEditor ? 'pointer' : 'not-allowed';
    });
  }

  /* ---------------- 注入位置 1：左侧竖排工具栏 ---------------- */

  function injectSidebar() {
    const bar = document.querySelector(SEL.sidebarBar);
    if (!bar) return;

    let copyBtn = bar.querySelector(`#${BTN_ID}`);
    if (!copyBtn) {
      copyBtn = createCopyBtn();
      bar.appendChild(copyBtn);
    }
    let modeBtn = bar.querySelector(`#${BTN_MODE_ID}`);
    if (!modeBtn) {
      modeBtn = createModeBtn();
      copyBtn.after(modeBtn);
    } else if (modeBtn.previousElementSibling !== copyBtn) {
      copyBtn.after(modeBtn);
    }
    let geoBtn = bar.querySelector(`#${BTN_GEO_ID}`);
    if (!geoBtn) {
      geoBtn = createGeoBtn();
      modeBtn.after(geoBtn);
    } else if (geoBtn.previousElementSibling !== modeBtn) {
      modeBtn.after(geoBtn);
    }
    let anchorBtn = bar.querySelector(`#${BTN_ANCHOR_ID}`);
    if (!anchorBtn) {
      anchorBtn = createAnchorBtn();
      geoBtn.after(anchorBtn);
    } else if (anchorBtn.previousElementSibling !== geoBtn) {
      geoBtn.after(anchorBtn);
    }
    let helpBtn = bar.querySelector(`#${BTN_HELP_ID}`);
    if (!helpBtn) {
      helpBtn = createHelpBtn();
      anchorBtn.after(helpBtn);
    } else if (helpBtn.previousElementSibling !== anchorBtn) {
      anchorBtn.after(helpBtn);
    }
  }

  /* ---------------- 注入位置 2：面板内 n-tag 右侧（🔆 📏 🧬 🔰 ❌） ---------------- */

  function injectAppPanels() {
    document.querySelectorAll(SEL.panel).forEach((panel) => {
      const tag = panel.querySelector(SEL.panelTag);
      const copyBtn = panel.querySelector(`#${BTN_ID}`);
      const geoBtn = panel.querySelector(`#${BTN_GEO_ID}`);
      const selfRuleBtn = panel.querySelector(`#${BTN_SELFRULE_ID}`);
      const pasteBtn = panel.querySelector(`#${BTN_PASTE_ID}`);
      const clearBtn = panel.querySelector(`#${BTN_CLEAR_ID}`);

      if (!tag) {
        copyBtn?.remove();
        geoBtn?.remove();
        selfRuleBtn?.remove();
        pasteBtn?.remove();
        clearBtn?.remove();
        return;
      }

      if (!copyBtn) {
        tag.after(createCopyBtn());
      } else if (copyBtn.previousElementSibling !== tag) {
        tag.after(copyBtn);
      }
      const copyEl = panel.querySelector(`#${BTN_ID}`);
      if (!geoBtn) {
        copyEl.after(createGeoBtn());
      } else if (geoBtn.previousElementSibling !== copyEl) {
        copyEl.after(geoBtn);
      }
      const geoEl = panel.querySelector(`#${BTN_GEO_ID}`);
      if (!selfRuleBtn) {
        geoEl.after(createSelfRuleBtn());
      } else if (selfRuleBtn.previousElementSibling !== geoEl) {
        geoEl.after(selfRuleBtn);
      }
      const selfRuleEl = panel.querySelector(`#${BTN_SELFRULE_ID}`);
      if (!pasteBtn) {
        selfRuleEl.after(createPasteBtn());
      } else if (pasteBtn.previousElementSibling !== selfRuleEl) {
        selfRuleEl.after(pasteBtn);
      }
      const pasteEl = panel.querySelector(`#${BTN_PASTE_ID}`);
      if (!clearBtn) {
        pasteEl.after(createClearBtn());
      } else if (clearBtn.previousElementSibling !== pasteEl) {
        pasteEl.after(clearBtn);
      }
    });
  }

  /* ---------------- 统一维护 ---------------- */

  function injectAll() {
    injectSidebar();
    injectAppPanels();
    refreshAll();
  }

  let injectPending = false;
  function scheduleInject() {
    if (injectPending) return;
    injectPending = true;
    requestAnimationFrame(() => {
      injectPending = false;
      injectAll();
    });
  }

  /* ---------------- 状态同步触发点 ---------------- */

  document.addEventListener('click', (e) => {
    const t = e.target;
    if (
      t.closest?.(SEL.treeNode) ||
      t.closest?.(SEL.table) ||
      (t.tagName === 'IMG' || t.closest?.('img'))
    ) {
      setTimeout(refreshAll, 300);
      setTimeout(refreshAll, 800);
    }
  }, true);

  document.addEventListener('click', (e) => {
    const menu = document.getElementById('gkd-mode-menu');
    if (menu && !menu.contains(e.target) && !e.target.closest(`#${BTN_MODE_ID}`)) {
      removeMenu();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      removeMenu();
      removeHelp();
      removeGeoPanel();
    }
  });

  /* ---------------- 启动 ---------------- */

  loadMode();

  const boot = () => {
    const hl = document.createElement('style');
    hl.textContent = `.${ANCHOR_HL_CLS}{box-shadow:inset 0 0 0 2px #f0a020;border-radius:4px;}`;
    document.head.appendChild(hl);
    injectAll();
    new MutationObserver(() => scheduleInject()).observe(document.body, { childList: true, subtree: true });
  };

  boot();
})();
