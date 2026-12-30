export type JournalDiscipline =
  | 'general'
  | 'cs_ai'
  | 'energy_ee'
  | 'materials_chem'
  | 'bio_med'
  | 'sci_bio'
  | 'math_phys'
  | 'edu_social'
  | 'econ_psych'

export type JcrQuartile = 'Q1' | 'Q2' | 'Q3' | 'Q4' | 'ESCI' | '中文核心' | 'CSSCI' | '待核验'

export interface IfPoint {
  year: number
  value: number
}

export interface JournalNode {
  id: string
  publisherId: string
  flagshipId?: string
  name: string
  cnName?: string
  abbr: string
  issn: string
  eissn?: string
  discipline: JournalDiscipline
  /** SCI / JCR 分区（如 Q1 / Q2，或中文核心 / CSSCI） */
  jcrQuartile?: JcrQuartile
  /** 中科院分区（如 中科院 1区 Top / 中科院 2区；未导入官方表时标明待核验） */
  casDivision?: string
  /** 中科院大类学科 */
  casCategory?: string
  /** 近几年 IF 变化序列（导入官方 JCR 表或由后端 OpenAlex 指标同步后自动绘制折线图） */
  ifHistory?: IfPoint[]
  /** 指标来源与年份说明 */
  metricsSource?: string
  tierHint: string
  oaType: 'hybrid' | 'gold_oa' | 'diamond_oa' | 'subscription'
  submissionUrl?: string
  scholarQuery: string
  scopeTags: string[]
  checklistTemplate: string[]
}

export interface JournalPublisher {
  id: string
  name: string
  cnName: string
  tagline: string
  accentColor: string
  flagshipName: string
  flagshipSummary: string
  journals: JournalNode[]
}

export const DISCIPLINE_OPTIONS: Array<{ id: 'all' | JournalDiscipline; label: string }> = [
  { id: 'all', label: '全部学科' },
  { id: 'general', label: '综合顶刊' },
  { id: 'cs_ai', label: '计算机与 AI' },
  { id: 'energy_ee', label: '能源与电气' },
  { id: 'materials_chem', label: '材料与化学' },
  { id: 'bio_med', label: '生物与医学' },
  { id: 'math_phys', label: '数学与物理' },
  { id: 'edu_social', label: '教育与社科' },
  { id: 'econ_psych', label: '经管与心理' },
]

const IEEE_CHECKLIST = [
  'IEEE 双栏模板（LaTeX / Word）与合规页数',
  'Cover Letter（突出创新点与工程验证）',
  '高分辨率矢量图（≥300 dpi）',
  '作者 ORCID 与基金项目编号核对',
  '数据与代码可用性说明',
]

const ELSEVIER_CHECKLIST = [
  'Highlights（3–5 条，每条 ≤85 字符）',
  'Graphical Abstract（图文摘要）',
  'CRediT Author Statement（作者贡献声明）',
  'Declaration of Competing Interest（利益冲突声明）',
  'Data Availability Statement（数据可用性声明）',
]

const NATURE_CHECKLIST = [
  'Reporting Summary（自然系列必填核查表）',
  'Code & Data Availability 开源仓库说明',
  'Source Data（主图对应原始数据表）',
  'Cover Letter（面向跨学科编辑提炼突破）',
]

const CN_CHECKLIST = [
  '中英文标题、摘要与关键词（英文摘要详尽）',
  '期刊官方排版模板与中图分类号',
  '基金项目编号与作者单位规范署名',
  '查重率自查与匿名审稿脱敏检查',
]

/**
 * 覆盖 8 大出版集群、38 本高频代表期刊。
 * 为避免误导投稿，官方逐年 IF 与最新中科院分区不写死猜测值，
 * 支持通过界面「导入分区/IF 表」或后端同步真实年度数据后自动点亮折线图与双分区徽章。
 */
export const FALLBACK_PUBLISHERS: JournalPublisher[] = [
  {
    id: 'ieee',
    name: 'IEEE',
    cnName: '电气电子工程师学会',
    tagline: '电子信息、人工智能、电力能源与传感核心集群',
    accentColor: '#2563eb',
    flagshipName: 'Proceedings of the IEEE',
    flagshipSummary: '覆盖 AI、智能电网、工业信息、通信、机器人与传感器的顶级工程期刊矩阵',
    journals: [
      {
        id: 'ieee-tpami',
        publisherId: 'ieee',
        name: 'IEEE Transactions on Pattern Analysis and Machine Intelligence',
        cnName: 'IEEE 模式分析与机器智能汇刊',
        abbr: 'IEEE TPAMI',
        issn: '0162-8828',
        discipline: 'cs_ai',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '计算机科学',
        ifHistory: [],
        tierHint: 'AI 与计算机视觉旗舰汇刊（导入官方表或联网同步后显示最新分区与历年 IF）',
        oaType: 'hybrid',
        scholarQuery: 'IEEE Transactions on Pattern Analysis and Machine Intelligence',
        scopeTags: ['深度学习', '计算机视觉', '机器学习'],
        checklistTemplate: IEEE_CHECKLIST,
      },
      {
        id: 'ieee-tnnls',
        publisherId: 'ieee',
        name: 'IEEE Transactions on Neural Networks and Learning Systems',
        cnName: 'IEEE 神经网络与学习系统汇刊',
        abbr: 'IEEE TNNLS',
        issn: '2162-237X',
        discipline: 'cs_ai',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '计算机科学',
        ifHistory: [],
        tierHint: '神经网络、时序学习与表征建模核心汇刊',
        oaType: 'hybrid',
        scholarQuery: 'IEEE Transactions on Neural Networks and Learning Systems',
        scopeTags: ['神经网络', '时序预测', '强化学习'],
        checklistTemplate: IEEE_CHECKLIST,
      },
      {
        id: 'ieee-tii',
        publisherId: 'ieee',
        name: 'IEEE Transactions on Industrial Informatics',
        cnName: 'IEEE 工业信息汇刊',
        abbr: 'IEEE TII',
        issn: '1551-3203',
        discipline: 'cs_ai',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '计算机科学',
        ifHistory: [],
        tierHint: '工业智能与信息物理系统高水平汇刊',
        oaType: 'hybrid',
        scholarQuery: 'IEEE Transactions on Industrial Informatics',
        scopeTags: ['工业智能', '预测建模', '边缘计算'],
        checklistTemplate: IEEE_CHECKLIST,
      },
      {
        id: 'ieee-tsg',
        publisherId: 'ieee',
        name: 'IEEE Transactions on Smart Grid',
        cnName: 'IEEE 智能电网汇刊',
        abbr: 'IEEE TSG',
        issn: '1949-3053',
        discipline: 'energy_ee',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '工程技术',
        ifHistory: [],
        tierHint: '智能电网、光储联合预测与微网调度旗舰汇刊',
        oaType: 'hybrid',
        scholarQuery: 'IEEE Transactions on Smart Grid',
        scopeTags: ['光储联合', '不确定性预测', '微网调度'],
        checklistTemplate: IEEE_CHECKLIST,
      },
      {
        id: 'ieee-tste',
        publisherId: 'ieee',
        name: 'IEEE Transactions on Sustainable Energy',
        cnName: 'IEEE 可持续能源汇刊',
        abbr: 'IEEE TSTE',
        issn: '1949-3029',
        discipline: 'energy_ee',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '工程技术',
        ifHistory: [],
        tierHint: '新能源发电、风光储并网与概率预测权威汇刊',
        oaType: 'hybrid',
        scholarQuery: 'IEEE Transactions on Sustainable Energy',
        scopeTags: ['光伏预测', '风电并网', '储能优化'],
        checklistTemplate: IEEE_CHECKLIST,
      },
      {
        id: 'ieee-sensors',
        publisherId: 'ieee',
        name: 'IEEE Sensors Journal',
        cnName: 'IEEE 传感器期刊',
        abbr: 'IEEE SJ',
        issn: '1530-437X',
        discipline: 'energy_ee',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '工程技术',
        ifHistory: [],
        tierHint: '传感测量、遥测缺失修复与状态估计高频投稿刊',
        oaType: 'hybrid',
        scholarQuery: 'IEEE Sensors Journal',
        scopeTags: ['遥测传感', '缺失值修复', '状态估计'],
        checklistTemplate: IEEE_CHECKLIST,
      },
      {
        id: 'ieee-tro',
        publisherId: 'ieee',
        name: 'IEEE Transactions on Robotics',
        cnName: 'IEEE 机器人汇刊',
        abbr: 'IEEE T-RO',
        issn: '1552-3098',
        discipline: 'cs_ai',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '计算机科学',
        ifHistory: [],
        tierHint: '具身智能、机器人控制与自主导航旗舰汇刊',
        oaType: 'hybrid',
        scholarQuery: 'IEEE Transactions on Robotics',
        scopeTags: ['具身智能', '运动规划', '机器人控制'],
        checklistTemplate: IEEE_CHECKLIST,
      },
    ],
  },
  {
    id: 'elsevier',
    name: 'Elsevier',
    cnName: '爱思唯尔',
    tagline: '全球最大工程、能源、AI 应用与教育期刊集群',
    accentColor: '#ea580c',
    flagshipName: 'ScienceDirect 旗舰期刊矩阵',
    flagshipSummary: '覆盖能源储能、AI 工程应用、材料科学、教育技术与生物医学',
    journals: [
      {
        id: 'els-ae',
        publisherId: 'elsevier',
        name: 'Applied Energy',
        cnName: '应用能源',
        abbr: 'AE',
        issn: '0306-2619',
        discipline: 'energy_ee',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '工程技术',
        ifHistory: [],
        tierHint: '能源系统建模、可再生能源与储能调度顶刊',
        oaType: 'hybrid',
        scholarQuery: 'Applied Energy',
        scopeTags: ['可再生能源', '储能系统', '能量管理'],
        checklistTemplate: ELSEVIER_CHECKLIST,
      },
      {
        id: 'els-jes',
        publisherId: 'elsevier',
        name: 'Journal of Energy Storage',
        cnName: '储能期刊',
        abbr: 'JES',
        issn: '2352-152X',
        discipline: 'energy_ee',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '工程技术',
        ifHistory: [],
        tierHint: '锂电池 SOC/SOH、储能预测与热管理核心期刊',
        oaType: 'hybrid',
        scholarQuery: 'Journal of Energy Storage',
        scopeTags: ['锂电池 SOC', '储能预测', '退化建模'],
        checklistTemplate: ELSEVIER_CHECKLIST,
      },
      {
        id: 'els-eswa',
        publisherId: 'elsevier',
        name: 'Expert Systems with Applications',
        cnName: '专家系统与应用',
        abbr: 'ESWA',
        issn: '0957-4174',
        discipline: 'cs_ai',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '计算机科学',
        ifHistory: [],
        tierHint: 'AI 应用、时序预测与智能决策主流高产期刊',
        oaType: 'hybrid',
        scholarQuery: 'Expert Systems with Applications',
        scopeTags: ['机器学习应用', '时序预测', '智能决策'],
        checklistTemplate: ELSEVIER_CHECKLIST,
      },
      {
        id: 'els-kbs',
        publisherId: 'elsevier',
        name: 'Knowledge-Based Systems',
        cnName: '知识系统',
        abbr: 'KBS',
        issn: '0950-7051',
        discipline: 'cs_ai',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '计算机科学',
        ifHistory: [],
        tierHint: '知识工程、图神经网络与不确定性推理核心期刊',
        oaType: 'hybrid',
        scholarQuery: 'Knowledge-Based Systems',
        scopeTags: ['知识图谱', '深度模型', '不确定性'],
        checklistTemplate: ELSEVIER_CHECKLIST,
      },
      {
        id: 'els-ce',
        publisherId: 'elsevier',
        name: 'Computers & Education',
        cnName: '计算机与教育',
        abbr: 'C&E',
        issn: '0360-1315',
        discipline: 'edu_social',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '教育学',
        ifHistory: [],
        tierHint: '教育数字化与 AI 辅助教学国际顶刊',
        oaType: 'hybrid',
        scholarQuery: 'Computers & Education',
        scopeTags: ['教育技术', 'AI 辅助学习', '教学实证'],
        checklistTemplate: ELSEVIER_CHECKLIST,
      },
      {
        id: 'els-acta-mat',
        publisherId: 'elsevier',
        name: 'Acta Materialia',
        cnName: '材料学报（国际）',
        abbr: 'Acta Mater.',
        issn: '1359-6454',
        discipline: 'materials_chem',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '材料科学',
        ifHistory: [],
        tierHint: '金属与功能材料结构-性能机理权威期刊',
        oaType: 'hybrid',
        scholarQuery: 'Acta Materialia',
        scopeTags: ['材料机理', '微结构', '功能材料'],
        checklistTemplate: ELSEVIER_CHECKLIST,
      },
    ],
  },
  {
    id: 'springer_nature',
    name: 'Springer Nature',
    cnName: '施普林格·自然',
    tagline: 'Nature 系列旗舰刊与跨学科顶级子刊集群',
    accentColor: '#dc2626',
    flagshipName: 'Nature',
    flagshipSummary: '以 Nature 为旗舰，辐射能源、机器智能、综合通讯与生物医学子刊',
    journals: [
      {
        id: 'sn-nature',
        publisherId: 'springer_nature',
        name: 'Nature',
        cnName: '自然',
        abbr: 'Nature',
        issn: '0028-0836',
        discipline: 'general',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '综合性期刊',
        ifHistory: [],
        tierHint: '全球综合自然科学最高旗舰期刊',
        oaType: 'hybrid',
        scholarQuery: 'Nature',
        scopeTags: ['重大科学发现', '跨学科突破', '基础研究'],
        checklistTemplate: NATURE_CHECKLIST,
      },
      {
        id: 'sn-nat-energy',
        publisherId: 'springer_nature',
        name: 'Nature Energy',
        cnName: '自然·能源',
        abbr: 'Nat. Energy',
        issn: '2058-7546',
        discipline: 'energy_ee',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '能源与材料',
        ifHistory: [],
        tierHint: '能源科学与储能方向旗舰大子刊',
        oaType: 'hybrid',
        scholarQuery: 'Nature Energy',
        scopeTags: ['能源转型', '储能技术', '电网脱碳'],
        checklistTemplate: NATURE_CHECKLIST,
      },
      {
        id: 'sn-nmi',
        publisherId: 'springer_nature',
        name: 'Nature Machine Intelligence',
        cnName: '自然·机器智能',
        abbr: 'NMI',
        issn: '2522-5839',
        discipline: 'cs_ai',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '计算机科学',
        ifHistory: [],
        tierHint: 'AI 与 AI for Science 顶级跨学科子刊',
        oaType: 'hybrid',
        scholarQuery: 'Nature Machine Intelligence',
        scopeTags: ['科学智能', '基础模型', '具身智能'],
        checklistTemplate: NATURE_CHECKLIST,
      },
      {
        id: 'sn-nc',
        publisherId: 'springer_nature',
        name: 'Nature Communications',
        cnName: '自然·通讯',
        abbr: 'Nat. Commun.',
        issn: '2041-1723',
        discipline: 'general',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '综合性期刊',
        ifHistory: [],
        tierHint: '高影响力综合自然科学完全 OA 期刊',
        oaType: 'gold_oa',
        scholarQuery: 'Nature Communications',
        scopeTags: ['跨学科', '能源材料', '计算科学'],
        checklistTemplate: NATURE_CHECKLIST,
      },
      {
        id: 'sn-ijcv',
        publisherId: 'springer_nature',
        name: 'International Journal of Computer Vision',
        cnName: '国际计算机视觉期刊',
        abbr: 'IJCV',
        issn: '0920-5691',
        discipline: 'cs_ai',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '计算机科学',
        ifHistory: [],
        tierHint: '计算机视觉与三维重建传统顶刊',
        oaType: 'hybrid',
        scholarQuery: 'International Journal of Computer Vision',
        scopeTags: ['计算机视觉', '三维重建', '多模态'],
        checklistTemplate: NATURE_CHECKLIST,
      },
    ],
  },
  {
    id: 'aaas',
    name: 'AAAS / Science',
    cnName: '美国科学促进会',
    tagline: 'Science 旗舰主刊与前沿机器人/综合子刊',
    accentColor: '#7c3aed',
    flagshipName: 'Science',
    flagshipSummary: 'Science 领衔，覆盖 Science Advances 与 Science Robotics 等前沿交叉领域',
    journals: [
      {
        id: 'aaas-science',
        publisherId: 'aaas',
        name: 'Science',
        cnName: '科学',
        abbr: 'Science',
        issn: '0036-8075',
        discipline: 'general',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '综合性期刊',
        ifHistory: [],
        tierHint: '全球综合自然科学最高旗舰期刊',
        oaType: 'subscription',
        scholarQuery: 'Science',
        scopeTags: ['重大突破', '跨学科', '前沿科学'],
        checklistTemplate: NATURE_CHECKLIST,
      },
      {
        id: 'aaas-sciadv',
        publisherId: 'aaas',
        name: 'Science Advances',
        cnName: '科学·进展',
        abbr: 'Sci. Adv.',
        issn: '2375-2548',
        discipline: 'general',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '综合性期刊',
        ifHistory: [],
        tierHint: 'Science 旗下综合性完全 OA 旗舰子刊',
        oaType: 'gold_oa',
        scholarQuery: 'Science Advances',
        scopeTags: ['综合交叉', '材料能源', '生命科学'],
        checklistTemplate: NATURE_CHECKLIST,
      },
      {
        id: 'aaas-scirobotics',
        publisherId: 'aaas',
        name: 'Science Robotics',
        cnName: '科学·机器人',
        abbr: 'Sci. Robot.',
        issn: '2470-9476',
        discipline: 'cs_ai',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '计算机科学',
        ifHistory: [],
        tierHint: '具身智能与机器人系统顶级子刊',
        oaType: 'subscription',
        scholarQuery: 'Science Robotics',
        scopeTags: ['具身智能', '仿生机器人', '自主操作'],
        checklistTemplate: NATURE_CHECKLIST,
      },
    ],
  },
  {
    id: 'acm',
    name: 'ACM',
    cnName: '美国计算机协会',
    tagline: '计算机系统、算法、数据挖掘与人机交互核心期刊',
    accentColor: '#0284c7',
    flagshipName: 'Journal of the ACM',
    flagshipSummary: 'CS 理论、综述、数据挖掘与软件工程核心期刊矩阵',
    journals: [
      {
        id: 'acm-csur',
        publisherId: 'acm',
        name: 'ACM Computing Surveys',
        cnName: 'ACM 计算综述',
        abbr: 'ACM CSUR',
        issn: '0360-0300',
        discipline: 'cs_ai',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '计算机科学',
        ifHistory: [],
        tierHint: '计算机全领域权威综述期刊（适合系统性综述投稿）',
        oaType: 'hybrid',
        scholarQuery: 'ACM Computing Surveys',
        scopeTags: ['系统综述', 'AI 进展', '计算系统'],
        checklistTemplate: IEEE_CHECKLIST,
      },
      {
        id: 'acm-tkdd',
        publisherId: 'acm',
        name: 'ACM Transactions on Knowledge Discovery from Data',
        cnName: 'ACM 数据知识发现汇刊',
        abbr: 'ACM TKDD',
        issn: '1556-4681',
        discipline: 'cs_ai',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '计算机科学',
        ifHistory: [],
        tierHint: '数据挖掘、时序分析与图学习经典汇刊',
        oaType: 'hybrid',
        scholarQuery: 'ACM Transactions on Knowledge Discovery from Data',
        scopeTags: ['数据挖掘', '时序建模', '异常检测'],
        checklistTemplate: IEEE_CHECKLIST,
      },
      {
        id: 'acm-tosem',
        publisherId: 'acm',
        name: 'ACM Transactions on Software Engineering and Methodology',
        cnName: 'ACM 软件工程与方法学汇刊',
        abbr: 'ACM TOSEM',
        issn: '1049-331X',
        discipline: 'cs_ai',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '计算机科学',
        ifHistory: [],
        tierHint: '软件工程与 AI4SE 顶刊',
        oaType: 'hybrid',
        scholarQuery: 'ACM Transactions on Software Engineering and Methodology',
        scopeTags: ['软件工程', '代码大模型', '程序验证'],
        checklistTemplate: IEEE_CHECKLIST,
      },
    ],
  },
  {
    id: 'wiley',
    name: 'Wiley',
    cnName: '威立出版集团',
    tagline: 'Advanced 系列材料/能源顶刊与心理教育主流期刊',
    accentColor: '#16a34a',
    flagshipName: 'Advanced Materials 集群',
    flagshipSummary: '覆盖先进材料、能源材料、智能系统与教育心理学',
    journals: [
      {
        id: 'wiley-am',
        publisherId: 'wiley',
        name: 'Advanced Materials',
        cnName: '先进材料',
        abbr: 'Adv. Mater.',
        issn: '0935-9648',
        discipline: 'materials_chem',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '材料科学',
        ifHistory: [],
        tierHint: '材料与能源交叉领域旗舰顶刊',
        oaType: 'hybrid',
        scholarQuery: 'Advanced Materials',
        scopeTags: ['先进材料', '电化学储能', '纳米器件'],
        checklistTemplate: ELSEVIER_CHECKLIST,
      },
      {
        id: 'wiley-aem',
        publisherId: 'wiley',
        name: 'Advanced Energy Materials',
        cnName: '先进能源材料',
        abbr: 'Adv. Energy Mater.',
        issn: '1614-6832',
        discipline: 'energy_ee',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '材料科学',
        ifHistory: [],
        tierHint: '光伏、电池与储能材料核心顶刊',
        oaType: 'hybrid',
        scholarQuery: 'Advanced Energy Materials',
        scopeTags: ['电池材料', '光伏器件', '储能电极'],
        checklistTemplate: ELSEVIER_CHECKLIST,
      },
      {
        id: 'wiley-bjet',
        publisherId: 'wiley',
        name: 'British Journal of Educational Technology',
        cnName: '英国教育技术期刊',
        abbr: 'BJET',
        issn: '0007-1013',
        discipline: 'edu_social',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '教育学',
        ifHistory: [],
        tierHint: '教育技术与智能教学高认可度国际期刊',
        oaType: 'hybrid',
        scholarQuery: 'British Journal of Educational Technology',
        scopeTags: ['智慧教育', '学习分析', '师范教育'],
        checklistTemplate: ELSEVIER_CHECKLIST,
      },
    ],
  },
  {
    id: 'science_bio_phys',
    name: 'APS / ACS / 医学与数理',
    cnName: '数理化生医权威学会集群',
    tagline: '物理、化学、数学、生物医学与经管心理代表刊',
    accentColor: '#be185d',
    flagshipName: 'PRL / JACS / NEJM / 管理科学矩阵',
    flagshipSummary: '面向理学、化学、生医与经管心理专业师生的跨学会高频刊',
    journals: [
      {
        id: 'aps-prl',
        publisherId: 'science_bio_phys',
        name: 'Physical Review Letters',
        cnName: '物理评论快报',
        abbr: 'PRL',
        issn: '0031-9007',
        discipline: 'math_phys',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '物理与天体物理',
        ifHistory: [],
        tierHint: '物理学全领域最权威快报期刊',
        oaType: 'hybrid',
        scholarQuery: 'Physical Review Letters',
        scopeTags: ['凝聚态物理', '量子信息', '统计物理'],
        checklistTemplate: IEEE_CHECKLIST,
      },
      {
        id: 'acs-jacs',
        publisherId: 'science_bio_phys',
        name: 'Journal of the American Chemical Society',
        cnName: '美国化学会志',
        abbr: 'JACS',
        issn: '0002-7863',
        discipline: 'materials_chem',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '化学',
        ifHistory: [],
        tierHint: '化学学科旗舰顶刊',
        oaType: 'hybrid',
        scholarQuery: 'Journal of the American Chemical Society',
        scopeTags: ['合成化学', '电化学', '催化材料'],
        checklistTemplate: ELSEVIER_CHECKLIST,
      },
      {
        id: 'med-lancet-dh',
        publisherId: 'science_bio_phys',
        name: 'The Lancet Digital Health',
        cnName: '柳叶刀·数字医疗',
        abbr: 'Lancet Digit. Health',
        issn: '2589-7500',
        discipline: 'bio_med',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '医学',
        ifHistory: [],
        tierHint: '医学人工智能与临床数字健康旗舰子刊',
        oaType: 'gold_oa',
        scholarQuery: 'The Lancet Digital Health',
        scopeTags: ['医疗 AI', '临床预测', '数字健康'],
        checklistTemplate: NATURE_CHECKLIST,
      },
      {
        id: 'bio-bioinformatics',
        publisherId: 'science_bio_phys',
        name: 'Bioinformatics',
        cnName: '生物信息学',
        abbr: 'Bioinformatics',
        issn: '1367-4803',
        discipline: 'bio_med',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '生物学',
        ifHistory: [],
        tierHint: '生物信息算法与计算生物学经典主流期刊',
        oaType: 'gold_oa',
        scholarQuery: 'Bioinformatics',
        scopeTags: ['生信算法', '基因组学', '蛋白质建模'],
        checklistTemplate: NATURE_CHECKLIST,
      },
      {
        id: 'math-siam-rev',
        publisherId: 'science_bio_phys',
        name: 'SIAM Review',
        cnName: 'SIAM 评论',
        abbr: 'SIAM Rev.',
        issn: '0036-1445',
        discipline: 'math_phys',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '数学',
        ifHistory: [],
        tierHint: '应用数学与科学计算顶级期刊',
        oaType: 'subscription',
        scholarQuery: 'SIAM Review',
        scopeTags: ['应用数学', '优化理论', '数值计算'],
        checklistTemplate: IEEE_CHECKLIST,
      },
      {
        id: 'econ-ms',
        publisherId: 'science_bio_phys',
        name: 'Management Science',
        cnName: '管理科学',
        abbr: 'Manag. Sci.',
        issn: '0025-1909',
        discipline: 'econ_psych',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '管理学',
        ifHistory: [],
        tierHint: 'UTD24 经管与运筹决策顶级期刊',
        oaType: 'hybrid',
        scholarQuery: 'Management Science',
        scopeTags: ['运筹优化', '数据决策', '行为经济'],
        checklistTemplate: ELSEVIER_CHECKLIST,
      },
      {
        id: 'psych-ps',
        publisherId: 'science_bio_phys',
        name: 'Psychological Science',
        cnName: '心理科学',
        abbr: 'Psychol. Sci.',
        issn: '0956-7976',
        discipline: 'econ_psych',
        jcrQuartile: '待核验',
        casDivision: '待同步官方表',
        casCategory: '心理学',
        ifHistory: [],
        tierHint: '心理学实证研究旗舰期刊（注重预注册与开放数据）',
        oaType: 'hybrid',
        scholarQuery: 'Psychological Science',
        scopeTags: ['认知心理', '发展教育心理', '实证统计'],
        checklistTemplate: NATURE_CHECKLIST,
      },
    ],
  },
  {
    id: 'cnki',
    name: '中文核心 / CSCD / CSSCI',
    cnName: '国内高水平中文核心矩阵',
    tagline: '面向国内硕士点建设、师范教育与工程中文核心发表',
    accentColor: '#0d9488',
    flagshipName: '中文顶级核心期刊矩阵',
    flagshipSummary: '覆盖计算机、电气能源、教育学、心理学与经济管理的国内权威期刊',
    journals: [
      {
        id: 'cn-csee',
        publisherId: 'cnki',
        name: '中国电机工程学报',
        cnName: '中国电机工程学报',
        abbr: '电机学报',
        issn: '0258-8013',
        discipline: 'energy_ee',
        jcrQuartile: '中文核心',
        casDivision: 'EI / CSCD 核心',
        casCategory: '电气工程',
        ifHistory: [],
        tierHint: '国内电气与新能源领域旗舰期刊',
        oaType: 'subscription',
        scholarQuery: '中国电机工程学报',
        scopeTags: ['新能源并网', '储能控制', '电力系统'],
        checklistTemplate: CN_CHECKLIST,
      },
      {
        id: 'cn-jos',
        publisherId: 'cnki',
        name: '软件学报',
        cnName: '软件学报',
        abbr: '软件学报',
        issn: '1000-9825',
        discipline: 'cs_ai',
        jcrQuartile: '中文核心',
        casDivision: 'EI / CSCD 核心',
        casCategory: '计算机科学',
        ifHistory: [],
        tierHint: '国内计算机软件与人工智能旗舰中文期刊',
        oaType: 'diamond_oa',
        scholarQuery: '软件学报',
        scopeTags: ['人工智能', '系统软件', '算法理论'],
        checklistTemplate: CN_CHECKLIST,
      },
      {
        id: 'cn-cjc',
        publisherId: 'cnki',
        name: '计算机学报',
        cnName: '计算机学报',
        abbr: '计算机学报',
        issn: '0254-4164',
        discipline: 'cs_ai',
        jcrQuartile: '中文核心',
        casDivision: 'EI / CSCD 核心',
        casCategory: '计算机科学',
        ifHistory: [],
        tierHint: '国内计算机体系结构、算法与人工智能顶刊',
        oaType: 'subscription',
        scholarQuery: '计算机学报',
        scopeTags: ['机器学习', '数据挖掘', '计算机系统'],
        checklistTemplate: CN_CHECKLIST,
      },
      {
        id: 'cn-er',
        publisherId: 'cnki',
        name: '教育研究',
        cnName: '教育研究',
        abbr: '教育研究',
        issn: '1002-5731',
        discipline: 'edu_social',
        jcrQuartile: 'CSSCI',
        casDivision: 'CSSCI 权威核心',
        casCategory: '教育学',
        ifHistory: [],
        tierHint: '国内教育学最高权威期刊',
        oaType: 'subscription',
        scholarQuery: '教育研究',
        scopeTags: ['高等教育', '教师教育', '教育数字化'],
        checklistTemplate: CN_CHECKLIST,
      },
      {
        id: 'cn-et',
        publisherId: 'cnki',
        name: '电化教育研究',
        cnName: '电化教育研究',
        abbr: '电化教育研究',
        issn: '1003-1553',
        discipline: 'edu_social',
        jcrQuartile: 'CSSCI',
        casDivision: 'CSSCI 核心',
        casCategory: '教育技术学',
        ifHistory: [],
        tierHint: '国内教育数字化、AI 赋能教学与师范教改权威刊',
        oaType: 'subscription',
        scholarQuery: '电化教育研究',
        scopeTags: ['智慧教育', 'AI 教学', '师范生培养'],
        checklistTemplate: CN_CHECKLIST,
      },
      {
        id: 'cn-aps',
        publisherId: 'cnki',
        name: '心理学报',
        cnName: '心理学报',
        abbr: '心理学报',
        issn: '0439-755X',
        discipline: 'econ_psych',
        jcrQuartile: 'CSSCI',
        casDivision: 'CSCD / CSSCI 权威',
        casCategory: '心理学',
        ifHistory: [],
        tierHint: '国内心理学领域最高权威期刊',
        oaType: 'diamond_oa',
        scholarQuery: '心理学报',
        scopeTags: ['发展与教育心理', '认知神经', '心理测量'],
        checklistTemplate: CN_CHECKLIST,
      },
    ],
  },
]

export interface ImportedMetricPatch {
  issn: string
  jcrQuartile?: JcrQuartile
  casDivision?: string
  casCategory?: string
  ifHistory?: IfPoint[]
  metricsSource?: string
}

const STORAGE_KEY = 'hue.journal.metrics.v1'

export function loadImportedMetrics(): Record<string, ImportedMetricPatch> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, ImportedMetricPatch>
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

export function saveImportedMetrics(patches: ImportedMetricPatch[]): Record<string, ImportedMetricPatch> {
  const existing = loadImportedMetrics()
  for (const p of patches) {
    const key = p.issn.trim().toUpperCase()
    if (!key) continue
    existing[key] = { ...existing[key], ...p, issn: key }
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(existing))
  return existing
}

export function mergePublishers(
  base: JournalPublisher[],
  incoming: JournalPublisher[]
): JournalPublisher[] {
  const byPub = new Map<string, JournalPublisher>()
  for (const p of base) byPub.set(p.id, { ...p, journals: [...p.journals] })
  for (const p of incoming) {
    const existing = byPub.get(p.id)
    if (!existing) {
      byPub.set(p.id, { ...p, journals: [...p.journals] })
      continue
    }
    const byIssn = new Map(existing.journals.map((j) => [j.issn.toUpperCase(), j]))
    for (const j of p.journals) {
      const key = j.issn.toUpperCase()
      const prev = byIssn.get(key)
      if (prev) {
        Object.assign(prev, {
          ...prev,
          ...j,
          jcrQuartile: j.jcrQuartile ?? prev.jcrQuartile,
          casDivision: j.casDivision ?? prev.casDivision,
          casCategory: j.casCategory ?? prev.casCategory,
          ifHistory: j.ifHistory?.length ? j.ifHistory : prev.ifHistory,
        })
      } else {
        existing.journals.push(j)
      }
    }
  }
  return [...byPub.values()]
}

export function exportMetricsTemplateCsv(publishers: JournalPublisher[]): string {
  const header = 'issn,abbr,name,jcrQuartile,casDivision,casCategory,if_2022,if_2023,if_2024,if_2025,metricsSource'
  const rows = [header]
  const esc = (s: string) => (s.includes(',') || s.includes('"') ? `"${s.replaceAll('"', '""')}"` : s)
  for (const pub of publishers) {
    for (const j of pub.journals) {
      const byYr = new Map((j.ifHistory ?? []).map((p) => [p.year, String(p.value)]))
      rows.push([
        esc(j.issn),
        esc(j.abbr),
        esc(j.name),
        esc(j.jcrQuartile ?? ''),
        esc(j.casDivision ?? ''),
        esc(j.casCategory ?? ''),
        byYr.get(2022) ?? '',
        byYr.get(2023) ?? '',
        byYr.get(2024) ?? '',
        byYr.get(2025) ?? '',
        esc(j.metricsSource ?? ''),
      ].join(','))
    }
  }
  return '\uFEFF' + rows.join('\r\n')
}

export function applyMetricsToPublishers(
  publishers: JournalPublisher[],
  patches: Record<string, ImportedMetricPatch>
): JournalPublisher[] {
  return publishers.map((pub) => ({
    ...pub,
    journals: pub.journals.map((j) => {
      const patch = patches[j.issn.trim().toUpperCase()]
      if (!patch) return j
      return {
        ...j,
        jcrQuartile: patch.jcrQuartile ?? j.jcrQuartile,
        casDivision: patch.casDivision ?? j.casDivision,
        casCategory: patch.casCategory ?? j.casCategory,
        ifHistory: patch.ifHistory?.length ? patch.ifHistory : j.ifHistory,
        metricsSource: patch.metricsSource ?? j.metricsSource ?? '本地导入官方分区/IF 表',
      }
    }),
  }))
}

/**
 * 解析用户导入的 JSON 或 CSV 分区/IF 表。
 * CSV 支持列：issn,jcrQuartile,casDivision,casCategory,if_2022,if_2023,if_2024,if_2025,metricsSource
 */
export function parseMetricsFile(text: string): ImportedMetricPatch[] {
  const trimmed = text.trim()
  if (!trimmed) return []
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    const parsed = JSON.parse(trimmed)
    const arr = Array.isArray(parsed) ? parsed : [parsed]
    return arr.filter((x) => x && typeof x.issn === 'string') as ImportedMetricPatch[]
  }
  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim())
  if (lines.length < 2) return []
  const headers = lines[0].split(',').map((h) => h.trim())
  const out: ImportedMetricPatch[] = []
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',').map((c) => c.trim())
    const row: Record<string, string> = {}
    headers.forEach((h, idx) => { row[h] = cols[idx] ?? '' })
    const issn = row.issn || row.ISSN
    if (!issn) continue
    const ifHistory: IfPoint[] = []
    for (const [k, v] of Object.entries(row)) {
      const m = /^if[_-]?(\d{4})$/i.exec(k)
      if (m && v) {
        const num = Number(v)
        if (Number.isFinite(num) && num >= 0) ifHistory.push({ year: Number(m[1]), value: num })
      }
    }
    ifHistory.sort((a, b) => a.year - b.year)
    out.push({
      issn,
      jcrQuartile: (row.jcrQuartile || row.JCR || undefined) as JcrQuartile | undefined,
      casDivision: row.casDivision || row.CAS || undefined,
      casCategory: row.casCategory || undefined,
      ifHistory: ifHistory.length ? ifHistory : undefined,
      metricsSource: row.metricsSource || '本地导入 CSV',
    })
  }
  return out
}
