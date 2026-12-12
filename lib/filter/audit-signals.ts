export interface AuditSignalMatch {
  boost: number;
  reason: string;
}

const AUDIT_SIGNALS: ReadonlyArray<{
  expression: RegExp;
  boost: number;
  reason: string;
}> = [
  { expression: /さっさと/u, boost: 0.25, reason: '急かす表現' },
  {
    expression: /いい加減/u,
    boost: 0.2,
    reason: '苛立ちを伴う可能性',
  },
  {
    expression: /いつまで.{0,12}(?:して|やって)/u,
    boost: 0.25,
    reason: '行動への圧力',
  },
  {
    expression: /まだ.{0,12}(?:してる|やってる)の/u,
    boost: 0.2,
    reason: '行動への批判的疑問',
  },
  {
    expression: /そろそろ.{0,20}(?:したら|すれば|して|行けば|進めば)/u,
    boost: 0.15,
    reason: '婉曲的な催促',
  },
  {
    expression:
      /(?:.{1,20}したら|.{1,20}してみたら|.{1,20}しといたら|.{1,20}しておいたら|.{1,20}すれば|.{1,20}してみれば|.{1,20}(?:行|戻|見|聞)けば|.{1,20}(?:使え|進め)ば|.{1,20}戻ったら|.{1,20}(?:入れ|置い|渡し|預け|持っ)とけば)[?？]?$/u,
    boost: 0.12,
    reason: '婉曲的な行動提案',
  },
  {
    expression: /(?:してほしい|してくれ)[?？!！]?$/u,
    boost: 0.18,
    reason: '行動要求の可能性',
  },
  {
    expression:
      /(?:食べ|行|戻|回復|迂回|逃げ|確認|共有|連絡|使|乗|準備|回収|探)ないと/u,
    boost: 0.08,
    reason: '行動の必要性を示す可能性',
  },
  {
    expression:
      /(?:食べる|行く|戻る|回復する|迂回する|逃げる|確認する|共有する|連絡する|使う|乗る|準備する|回収する|探す|やる|帰って準備する)べき/u,
    boost: 0.08,
    reason: '行動の方針を示す可能性',
  },
  {
    expression:
      /(?:この後|このあと|この先|後で|あとで|後々|そのうち|最後に|最終的に|結局|後半|終盤|次回|クリア後)/u,
    boost: 0.12,
    reason: '先の展開に触れる可能性',
  },
  {
    expression:
      /(?:黒幕|真犯人|犯人|正体|裏切|ラスボス|裏ボス|結末|オチ|真相|伏線|エンディング|生きて|死ぬ|仲間になる|敵になる|原作|ネタバレ|ねたばれ|spoiler)/iu,
    boost: 0.2,
    reason: 'ネタバレの可能性',
  },
  {
    expression:
      /(?:鳩|他枠|別枠|他視点|別視点|(?:さん|ちゃん|くん)(?:が|は|も)(?:もう|さっき|既に|すでに))/u,
    boost: 0.2,
    reason: '別視点情報の可能性',
  },
];

/** Signals only increase the chance of an AI audit; they never affect score. */
export function matchAuditSignals(text: string): AuditSignalMatch[] {
  return AUDIT_SIGNALS.filter(({ expression }) => expression.test(text)).map(
    ({ boost, reason }) => ({ boost, reason }),
  );
}
