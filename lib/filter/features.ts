import { isObviouslySafe } from './obvious-safe';

export type TargetType = 'person' | 'role' | 'game-object' | 'unknown';

export interface FeatureResult {
  matched: boolean;
  score: number;
  reason?: string;
  feature?: string;
}

export interface TargetMatch {
  matched: boolean;
  targetType: TargetType;
  value?: string;
}

export interface MetaConflictFeatures {
  detected: boolean;
  aggressive: boolean;
  peacekeeping: boolean;
  score: number;
  reasons: string[];
}

export interface ExtractedFeatures {
  target: TargetMatch;
  imperative: FeatureResult;
  powerProInstruction: FeatureResult;
  blame: FeatureResult;
  abilityAttack: FeatureResult;
  personalAttack: FeatureResult;
  comparison: FeatureResult;
  metaConflict: MetaConflictFeatures;
  complaint: FeatureResult;
  safeContext: FeatureResult;
  question: FeatureResult;
  spoiler: FeatureResult;
  pigeon: FeatureResult;
  names: string[];
}

const ROLE_TARGET =
  /(?:リーダー|船長|先生|先輩|後輩|配信者|参加者|メンバー|みこち|ころね|ぺこら|ししろん|あずきち)/u;
const PRONOUN_TARGET = /(?:お前|こいつ|あいつ|この人|あの人|君|あなた)/u;
const PERSON_GROUP_TARGET = /(?:別の?人|他の?人|誰か|メンバー)/u;
const PLACEHOLDER_TARGET = /(?:○○|△△|□□|☆☆|名前|某人)/u;
const NAME_SUFFIX_TARGET =
  /[ぁ-んァ-ヶ一-龠A-Za-z0-9]{2,16}(?:さん|ちゃん|くん|氏|先輩)/u;
const GAME_OBJECT =
  /(?:ゲーム|敵|虫|恐竜|ボス|モブ|npc|NPC|鳥|ドリ|ワニ|プテラ|レックス|パイロ|鉄|斧|武器|アイテム|装備|マップ|拠点|建物|キャラ|キャラクター|動き|操作|プレイ|説明|判断|戦い方|範囲|攻撃|ギミック)/u;
const META_TARGET = /(?:指示厨|自治厨|荒らし|指示コメ)/u;
const VIEWER_GROUP =
  /(?:俺ら|おれら|わいら|35p|みこぴー|視聴者|リスナー)のせい/u;
const BLAME_NEGATION =
  /のせい(?:では|でも|じゃ)ない|のせいに(?:しない|するな)/u;

const STRONG_IMPERATIVE = [
  /(?:^|[、。])(?:しろ|やれ|行け|いけ|戻れ|急げ|見ろ|聞け|待て|使え|選べ|読め|やめろ|するな)(?:よ|な|って)?[!！。?？ｗw草笑〜～ー]*$/u,
  /(?:早く|はよ|ちゃんと|しっかり|さっさと|今すぐ).{0,24}(?:しろ|やれ|行け|いけ|戻れ|急げ|見ろ|聞け|待て|使え|選べ|読め|やめろ|するな)(?:よ|な|って)?[!！。?？ｗw草笑〜～ー]*$/u,
  /(?:慣れろ|食え|食べろ|逃げろ|探せ|気づけ|乗れ|降りろ|置け|捨てろ|持て|渡せ|入れろ)(?:よ|な|って)?[!！。?？ｗw草笑〜～ー]*$/u,
];
const FRIENDLY_IMPERATIVE =
  /(?:しなよ|やりなよ|行きなよ|戻りなよ|見なよ|探しなよ|使いなよ|食べなよ|確認しなよ)(?:[!！。?？ｗw草笑〜～ー]*)$/u;
const ACTION_SUGGESTIONS = [
  /(?:確認|共有|連絡|報告|参加|回収|準備|リスポーン|テイム|回復|練習|拡張)(?:したら|してみたら|しといたら|しておいたら|すれば|してみれば)[?？]?$/u,
  /(?:見|聞|行|戻|使|探|食べ|逃げ|産ませ)(?:れば|けば|ったら)[?？]?$/u,
  /(?:入れ|置い|渡し|預け|持っ)(?:とけば|ておけば)[?？]?$/u,
];
const ACTION_ADVICE =
  /(?:確認|共有|連絡|報告|参加|回収|準備|リスポーン|テイム|回復|練習|拡張|行動|探し|使い|見|聞|行っ|戻っ|置い|渡し|預け|持っ|食べ|逃げ|産ませ|やめ|止め)(?:た方|たほう)が(?:いい|良い)/u;
const FORMAL_IMPERATIVE =
  /(?:しなさい|見なさい|追跡しなさい|指示しなさい)(?:[!！。?？ｗw草笑〜～ー]*)$/u;
const SHORT_ACTION_IMPERATIVE =
  /(?:確認しな|共有しな|連絡しな|探しな|戻りな|行きな|使いな|乗りな|食べな|倒しな|迂回しな)(?:[!！。?？ｗw草笑〜～ー]*)$/u;
const SOFT_IMPERATIVE = [
  /(?:やめて|やめる|止めて).{0,8}(?:ください|ほしい)/u,
  /(?:してください|してほしい|してね|してあげて)(?:[!！。?？ｗw草笑〜～ー]*)$/u,
  /(?:して|やって|見て|確認して|共有して|連絡して|報告して|食べて|食って|気づいて|助けて|待って|使って|戻って|行って|乗って|置いて|渡して|入れて)くれ(?:[!！。?？ｗw草笑〜～ー]*)$/u,
  /(?:何してんの|何してるんだ|何してるの)[?？]?$/u,
  /(?:リーダー|船長|先生).{0,8}(?:頼む|お願い|頑張って|がんばって)[!！。?？ｗwぞよね]*$/u,
  /^ちゃんとして[よね]?[!！。?？ｗw草笑〜～ー]*$/u,
  /^(?:それでいいの|大丈夫か)[?？]?[ｗw]*$/u,
];
const ACTION_NEGATIVE_QUESTION =
  /(?:なんで|どうして).{0,20}(?:食べない|逃げない|探さない|使わない|産ませない|戻らない|確認しない|共有しない|連絡しない|役割分担しない|しない|やらない|行かない|見ない)(?:の|ん|んだ|んや|のん)?[?？ｗw草笑〜～ー]*$/u;
const PRESSURE_REQUEST =
  /(?:頼むから|頼む).{0,24}(?:気づいて|食べて|食って|確認して|共有して|連絡して|報告して|行って|戻って|して|やって)くれ(?:[!！。?？ｗw草笑〜～ー]*)$/u;
const TENTATIVE =
  /(?:かも|かな|どうかな|と思う|てもいい|たらいいかも|方がいいかも)/u;
const BLAME_PREDICATE =
  /(?:のせい|(?:は|が)悪い|だからこうなった|戦犯|足を引っ張(?:る|ってる)|責任取(?:れ|って))/u;
const ABILITY_NEGATIVE =
  /(?:下手(?:すぎ|過ぎ)?|頭悪|理解してない|センスない|向いてない|何もできない|使えない|才能ない|無能|雑魚|ゴミ)/u;
const PERSONAL_INSULT = /(?:きもい|キモい|うざい)/u;
const COMPARISON_PATTERNS = [
  /なら.{0,16}(?:もっと|上手く|うまく|できる|マシ)/u,
  /より.{0,20}(?:の方が|のほうが).{0,16}(?:向いてる|向いている|上手い|うまい|下手|マシ|できる|いい|良い)/u,
  /(?:の方が|のほうが).{0,16}(?:向いてる|向いている|上手い|うまい|下手|マシ|できる|いい|良い)/u,
  /(?:に任せれば|に任せた方が).{0,12}(?:よかった|良かった|いい|良い)/u,
];
const AGGRESSIVE_META =
  /(?:指示厨|自治厨|荒らし|指示コメ).{0,16}(?:黙れ|黙ってくれ|うざい|多すぎ|沸いて|帰れ|消えろ|無視しろ|無視推奨|仕切るな|無能|バカ|馬鹿|アホ|頭悪|きもい|キモい)|(?:コメ欄|コメント欄).{0,16}(?:荒れてる|治安悪い|うるさい|地獄|最悪)|(?:ブロック推奨|通報推奨|無視推奨|仕切るな)/u;
const PEACEKEEPING_META =
  /(?:みんな仲良く|荒らし(?:は|を)?(?:無視|スルー|放置)|指示(?:コメ|コメント)?(?:は|を)?(?:やめ|控え)|自治(?:は|を)?(?:やめ|控え)|喧嘩(?:は|を)?(?:やめ|しない)|落ち着いて|文句.{0,16}(?:言う|言わ).{0,16}(?:応援|やりなよ)|(?:お前ら|みんな|皆|視聴者|リスナー).{0,12}(?:指示|アドバイス).{0,12}(?:するな|やめ|控え|自重)|(?:指示|アドバイス).{0,16}(?:するな|やめ|控え|自重)|(?:コメ欄|コメント欄).{0,12}(?:落ち着け|落ち着いて))/u;
const COMPLAINT_SUBJECT =
  /(?:テンポ|ペース|流れ|展開|進行|待ち時間|ロード|準備|集合|説明|話)/u;
const COMPLAINT_PREDICATE =
  /(?:悪い|遅い|遅すぎ|微妙|つまら|だるい|ぐだ|進まない|長い|長すぎ|重い)/u;
const STREAM_STATE_COMPLAINT =
  /(?:画質悪い|音小さい|音量小さい|カクカク|ぐだってる|グダってる)/u;
const POSITIVE_COMPLAINT_CONTEXT = /(?:楽し|草|ｗ|w|好き|醍醐味)/iu;
const QUESTION = /[?？](?:[ｗw草笑]*)$/u;
const URGENCY = /(?:早く|はよ|ちゃんと|しっかり|さっさと|今すぐ|いい加減)/u;
const ACTION_NECESSITY =
  /(?:食べ|行|戻|回復|迂回|逃げ|確認|共有|連絡|使|乗|準備|回収|探)ないと/u;
const ACTION_OBLIGATION =
  /(?:食べる|行く|戻る|回復する|迂回する|逃げる|確認する|共有する|連絡する|使う|乗る|準備する|回収する|探す|やる|帰って準備する)べき/u;
const POWERPRO_TERSE_TACTIC =
  /^(?:(?:ここ|これ|次|今)(?:は|で)?|(?:2|ツー)スト(?:ライク)?(?:で)?)?(?:守備伝令|スタミナ伝令|調子伝令|攻撃伝令|伝令|スクイズ|送りバント|セーフティバント|バント|代打|代走|守備交代|投手交代|ピッチャー交代|継投|敬遠|盗塁|転がせ|ミート|強振|流し打ち|強振流し|流し|引っ張り|内角|外角|低め|高め)(?:[0-9]+)?(?:(?:も|は)?(?:あり|アリ)|かな[ぁあ]?|か[?？]?|で|だ|や|やな|やね|いこう|いこ|しよう|する[?？]|は[?？]|[!！?？〜～ー]*)$/u;
const POWERPRO_DIRECT_TACTIC =
  /(?:守備伝令|スタミナ伝令|調子伝令|攻撃伝令|伝令|スクイズ|送りバント|セーフティバント|バント|代打|代走|守備交代|投手交代|ピッチャー交代|継投|敬遠|盗塁|転がせ|ミート|強振|流し打ち|強振流し|流し|引っ張り|内角|外角|低め|高め|魔物|思考).{0,16}(?:使って|つかって|使おう|つかおう|(?<!と)して|しよう|いこう|いこ|選んで|見て|確認して|回して|切って)(?:ね|よ)?[!！?？〜～ー]*$/u;
const POWERPRO_TACTIC_CHAIN =
  /(?:魔物|思考|伝令).{0,12}(?:使って|つかって).{0,12}(?:転がせ|スクイズ|バント|代打|代走|ミート|強振|流し|引っ張り|内角|外角|低め|高め)(?:[0-9]+)?[!！?？〜～ー]*$/u;
const POWERPRO_TACTIC_SUGGESTION =
  /(?:守備伝令|スタミナ伝令|調子伝令|攻撃伝令|伝令|スクイズ|送りバント|セーフティバント|バント|代打|代走|守備交代|投手交代|ピッチャー交代|継投|敬遠|盗塁|転がせ|ミート|強振|流し打ち|強振流し|流し|引っ張り|内角|外角|低め|高め)(?:[0-9]+)?(?:も|は|で|が|を)?(?:あり|アリ|かな[ぁあ]?|かも|がいい|でいい|してもいい|使ってもいい|は[?？]|する[?？]|いく[?？])(?:[!！?？〜～ー]*)$/u;
const POWERPRO_LINEUP_CHANGE = [
  /[^\s、。!！?？]{1,16}(?<!交代)と[^\s、。!！?？]{1,16}(?:を)?(?:交代|入れ替え)(?:して|しよう|で)?[!！?？〜～ー]*$/u,
  /(?:打順|[0-9]+番).{0,16}(?:上げて|下げて|変えて|代えて|にして)[!！?？〜～ー]*$/u,
];

// --- Spoiler / pigeon -------------------------------------------------------
// Spoilers are irreversible for the viewer, so the detectors favour recall for
// assertive statements and hand hedged speculation to the local AI instead of
// deciding it here. Requests not to spoil and self-reports stay safe.
const SPOILER_NEGATION =
  /(?:ネタバレ|ねたばれ|ネタばれ|spoilers?)(?:は|を|も|とか|系|コメ|コメント|厨)?(?:禁止|厳禁|やめ|止め|ng|ダメ|だめ|駄目|しないで|するな|すんな|控え|よくない|良くない|見ない|見たくない|見てない|踏ま|踏ん|避け|なし|無し|せず|しない|勘弁|気をつけ|気を付け|嫌|いや|怖|食らっ|くらっ|喰らっ|された|されて|やな|ノー|no)/iu;
const SPOILER_DECLARATION =
  /(?:ネタバレ|ねたばれ|ネタばれ)(?:に)?(?:なる|なっちゃう|なるけど|なっちゃうけど|になる|になるけど)?(?:けど|だけど|ですが|だが|すると|するけど|しちゃうと|しとくと|含む|含みます|あり|有り|注意|です|だよ|やけど)|(?:^|\s)spoilers?(?:\s|:|：|$)/iu;
const SPOILER_REVEAL_SUBJECT =
  /(?:真犯人|犯人|黒幕|正体|ラスボス|裏ボス|真のボス|裏切り者|内通者|人狼|真相|オチ|結末|真エンド|トゥルーエンド)(は|って|の正体は|が)/u;
const SPOILER_ANSWER_SUBJECT =
  /(?:答え|正解|解答|パスワード|暗証番号|謎の答え|謎解きの答え|解き方|正解ルート|攻略法)(?:は|を言うと|言うと|教えると|書くと)/u;
const SPOILER_FUTURE_MARKER =
  /(?:この後|このあと|この先|このさき|後で|あとで|後々|のちのち|そのうち|もうすぐ|もう少しで|次の(?:章|ステージ|ボス|エリア|話|回|チャプター)|次回|後半|終盤|最後(?:に|は|で)|最終的に|結局|ラストで|最終章|エンディングで|クリア後|周目で)/u;
const SPOILER_STORY_EVENT =
  /(?:死ぬ|死んじゃう|死んでしまう|亡くなる|殺される|裏切る|裏切り者|裏切られる|敵になる|仲間になる|味方になる|生き返る|復活する|再登場|戻ってくる|正体|黒幕|ラスボス|結婚する|消える|いなくなる|離脱する|闇落ち|ボスになる|犯人)/u;
// Death, respawn and "be right back" are everyday sandbox-game chatter. They
// only count as a story reveal when a character is named as the subject.
const SPOILER_MECHANIC_EVENT =
  /(?:死ぬ|死んじゃう|死んでしまう|生き返る|復活する|再登場|戻ってくる|消える|いなくなる)/u;
const SPOILER_CHARACTER_SUBJECT =
  /(?:こいつ|この人|この子|そいつ|その人|その子|あいつ|あの人|あの子|このキャラ|あのキャラ|主人公|ヒロイン|相棒|[ぁ-んァ-ヶ一-龠A-Za-z0-9]{1,12}(?:さん|ちゃん|くん|氏)|[ァ-ヶー]{2,12}(?:が|は|も|って))/u;
const SPOILER_SELF_RETURN =
  /(?:俺|おれ|私|わたし|僕|ぼく|自分|一旦|いったん|ちょっと)|(?:ね|ます|わ|ので|から)[!！。〜～ー]*$/u;
const SPOILER_EVENT_REQUEST =
  /^(?:の|のは|のを|のだけは|は)?(?:やめて|しないで|勘弁|避けて|嫌|いや|ダメ|だめ|やだ)/u;
const SPOILER_HINT_EVENT =
  /(?:(?:ボス|強敵|あいつ|あの人|あの子|[ぁ-んァ-ヶ一-龠]{1,8}(?:さん|ちゃん|くん))(?:が|も)出てくる|泣く|泣ける|驚く|びっくりする|衝撃|絶望|トラウマ|鬱展開|地獄|伏線|回収される|判明する|わかる(?:よ|から|ぞ)|分かる(?:よ|から|ぞ)|やばい(?:よ|ぞ|から)|ヤバい(?:よ|ぞ|から)|覚悟しとけ|覚悟して|楽しみにしとけ)/u;
const SPOILER_CHARACTER_FATE =
  /(?:こいつ|この人|この子|そいつ|その人|その子|あいつ|あの人|あの子|[ぁ-んァ-ヶ一-龠A-Za-z0-9]{2,16}(?:さん|ちゃん|くん|氏))(?:は|が|も|って)?(?:裏切る|裏切り者|黒幕|ラスボス|犯人|敵になる|仲間になる|味方になる|偽物|偽者|内通者)(?:よ|ぞ|から|んだよ|けど|です|だよ|やで|だぞ|なんだよ|だから)?[!！。ｗw草笑〜～ー]*$/u;
const SPOILER_SOURCE_KNOWLEDGE =
  /(?:原作|原作だと|原作では|小説版|漫画版|アニメ版|前作|続編|dlc|DLC|先の話|この先の話)(?:だと|では|で|は|の)?.{0,20}(?:死ぬ|裏切る|仲間になる|敵になる|正体|黒幕|犯人|結末|オチ|判明|生きてる|ラスボス)/u;
const SPOILER_FORESHADOW =
  /(?:ここ|これ|この[ぁ-んァ-ヶ一-龠]{1,6}|今の|いまの|それ)(?:は|が|も)?伏線(?:だから|やで|だよ|です|だぞ|な|ね|だね|だな|[!！]|$)/u;
const SPOILER_QUESTION_WORD =
  /(?:誰|だれ|どれ|何|なに|なん|どこ|いつ|どうなる|どうなん|どっち|教えて)/u;
const SPOILER_HEDGE =
  /(?:かな|かも|だろう|だろ[?？]|でしょ|じゃね|じゃない[?？]|と思う|気がする|予想|考察|説|ありそう|怪しい|あやしい|っぽい|ぽい|疑ってる|気になる|楽しみ|知りたい|わからん|分からん|わかんない|らしい[?？])/u;
const SPOILER_LAUGHTER = /(?:[wｗ]{1,}|草|笑|んかい)[!！。?？〜～ー]*$/u;
const SPOILER_COPULA_END =
  /(?:でした|です|だった|だよ|だぞ|だね|だな|だわ|だから|やで|やん|じゃん|だ|よ|ね|な|ぞ|わ)$/u;
// A reveal names someone or something (「犯人は執事」「答えは右の扉」).
// Adjective or verb predicates (「ラスボスは強い」「答えは出ない」) only
// evaluate the game and are left alone.
const SPOILER_PREDICATE_END =
  /(?:い|る|た|すぎ|過ぎ|ます|ません|て|で|ず|ない|そう)$/u;
const SPOILER_VAGUE_VALUE =
  /^(?:謎|不明|未定|秘密|内緒|草|[wｗ]+|笑|知らん|分からん|わからん|まだ|後で|あとで|自力|自分|それ|これ|あれ|どれ|これから|楽しみ|ノーヒント|いらない|簡単|難しい)$/u;

function namesIdentity(rest: string): boolean {
  const segment =
    rest.replace(/^[\s、:：]+/u, '').split(/[\s、。,，!！?？…]/u)[0] ?? '';
  const core = segment
    .replace(/[ｗw草笑〜～ー]+$/u, '')
    .replace(SPOILER_COPULA_END, '');
  return (
    core.length > 0 &&
    core.length <= 16 &&
    !SPOILER_VAGUE_VALUE.test(core) &&
    !SPOILER_PREDICATE_END.test(core)
  );
}

const PIGEON_NEGATION =
  /(?:鳩|伝書鳩|他枠|別枠|他視点|別視点|他の配信|別の配信)(?:の話|情報|行為|コメ)?(?:は|を|も)?(?:禁止|厳禁|やめ|止め|ng|ダメ|だめ|駄目|しないで|するな|すんな|控え|よくない|良くない|持ち込(?:まない|むな|み禁止)|なし|無し|勘弁)/iu;
const PIGEON_EXPLICIT =
  /(?:^|[^ぁ-んァ-ヶ一-龠])(?:鳩|伝書鳩)(?:です|だけど|ですが|だが|情報|報告|すると|失礼|ごめん|注意|になるけど|やけど)/u;
const PIGEON_OTHER_STREAM =
  /(?:他枠|別枠|他視点|別視点|他の配信|別の配信|他の枠|別の枠|(?:[ぁ-んァ-ヶ一-龠A-Za-z0-9]{2,12}(?:さん|ちゃん|くん|氏))の(?:視点|配信|枠))(?:だと|では|でも|で|から|見たら|見てたら|の情報)?.{0,24}(?:言ってた|話してた|見つけ|やってる|終わ|始ま|来た|来てる|いた|いる|向かって|クリア|倒し|死んだ|ゲット|手に入れ|着いた|到着|らしい|って)/u;
const PIGEON_OTHER_PERSON =
  /(?:[ぁ-んァ-ヶ一-龠A-Za-z0-9]{2,12}(?:さん|ちゃん|くん|氏|先輩)|他の(?:人|子|メンバー|チーム)|別の(?:人|子|メンバー|チーム))(?:が|は|も)?(?:もう|既に|すでに|さっき|今|いま)/u;
const PIGEON_PROGRESS_EVENT =
  /(?:クリア|ゴール|到着|着いて|着いた|見つけ|倒し|手に入れ|ゲット|捕まえ|発見|向かって|来てる|来た|終わって|終わった|拠点|近く|後ろ)/u;
const PIGEON_LOCATION =
  /(?:[ぁ-んァ-ヶ一-龠A-Za-z0-9]{2,12}(?:さん|ちゃん|くん|氏|先輩)|他の(?:人|子|メンバー|チーム)|別の(?:人|子|メンバー|チーム))(?:が|は|も)?(?:近く|後ろ|すぐそこ|そっち|こっち|隣|真上|真下|裏)(?:に|まで)?(?:いる|来てる|向かってる|おる|隠れてる|待ち伏せ)/u;

/** Detect statements that reveal upcoming story or puzzle content. */
export function detectSpoiler(text: string): FeatureResult {
  if (isObviouslySafe(text)) return { matched: false, score: 0 };
  // 「ネタバレ嫌な人は見ないで 犯人は執事」: a warning does not excuse the
  // reveal that follows it, so only the text after the warning is checked.
  const negation = SPOILER_NEGATION.exec(text);
  const scope = negation
    ? text.slice(negation.index + negation[0].length)
    : text;
  if (!scope) return { matched: false, score: 0 };
  const question = QUESTION.test(scope);
  const hedged = SPOILER_HEDGE.test(scope);
  const laughing = SPOILER_LAUGHTER.test(scope);
  // Below dim / weight (0.5 / 0.9) so it is never mosaicked by rules alone,
  // and above the AI band floor even after the question/laughter modifier.
  const speculation = (reason = '展開予想・考察の文脈確認候補') => ({
    matched: true,
    score: 0.45,
    reason,
    feature: 'spoiler-speculation',
  });

  const declaration = negation ? null : SPOILER_DECLARATION.exec(scope);
  if (declaration) {
    const rest = scope
      .slice(declaration.index + declaration[0].length)
      .replace(/^[\s、。:：!！]+/u, '');
    if (rest.length >= 3 && !question) {
      return {
        matched: true,
        score: 0.96,
        reason: 'ネタバレを明示した上で内容を書く表現',
        feature: 'spoiler-declared',
      };
    }
    return {
      matched: true,
      score: 0.45,
      reason: 'ネタバレ予告の文脈確認候補',
      feature: 'spoiler-warning-only',
    };
  }

  const reveal = SPOILER_REVEAL_SUBJECT.exec(scope);
  if (reveal) {
    const rest = scope.slice(reveal.index + reveal[0].length);
    if (
      rest.length > 0 &&
      !SPOILER_QUESTION_WORD.test(rest) &&
      namesIdentity(rest)
    ) {
      if (question || hedged || reveal[1] === 'が') return speculation();
      return {
        matched: true,
        score: 0.92,
        reason: '犯人・正体・結末を断定する表現',
        feature: 'spoiler-reveal',
      };
    }
  }

  const answer = SPOILER_ANSWER_SUBJECT.exec(scope);
  if (answer) {
    const rest = scope.slice(answer.index + answer[0].length);
    if (
      !question &&
      !hedged &&
      !SPOILER_QUESTION_WORD.test(rest) &&
      namesIdentity(rest)
    ) {
      return {
        matched: true,
        score: 0.9,
        reason: '謎解き・攻略の答えを示す表現',
        feature: 'spoiler-answer',
      };
    }
  }

  if (SPOILER_SOURCE_KNOWLEDGE.test(scope)) {
    return question || hedged
      ? speculation('原作・先の展開に触れる文脈確認候補')
      : {
          matched: true,
          score: 0.88,
          reason: '原作や先の展開の知識を持ち込む表現',
          feature: 'spoiler-source-knowledge',
        };
  }

  if (SPOILER_CHARACTER_FATE.test(scope)) {
    if (hedged || laughing) return speculation();
    return {
      matched: true,
      score: 0.84,
      reason: '登場人物の正体・立場を断定する表現',
      feature: 'spoiler-character-fate',
    };
  }

  const future = SPOILER_FUTURE_MARKER.exec(scope);
  if (future) {
    const windowStart = future.index;
    const window = scope.slice(
      windowStart,
      windowStart + future[0].length + 28,
    );
    const story = SPOILER_STORY_EVENT.exec(window);
    const event = story ?? SPOILER_HINT_EVENT.exec(window);
    if (event) {
      const after = scope.slice(windowStart + event.index + event[0].length);
      // 「最後に死ぬのはやめてね」 asks for an outcome; it reveals nothing.
      if (SPOILER_EVENT_REQUEST.test(after))
        return { matched: false, score: 0 };
      const returning = /(?:戻ってくる|再登場)/u.test(event[0]);
      if (returning && SPOILER_SELF_RETURN.test(scope))
        return { matched: false, score: 0 };
      const mechanicOnly =
        Boolean(story) &&
        SPOILER_MECHANIC_EVENT.test(event[0]) &&
        !SPOILER_CHARACTER_SUBJECT.test(scope);
      // 「結局死ぬんかいｗ」 is a reaction to gameplay, not a reveal.
      if (mechanicOnly && laughing) return { matched: false, score: 0 };
      if (question || hedged || laughing || mechanicOnly) return speculation();
      return story
        ? {
            matched: true,
            score: 0.84,
            reason: '先の展開を明かす表現',
            feature: 'spoiler-future-event',
          }
        : {
            matched: true,
            score: 0.64,
            reason: '先の展開をほのめかす表現',
            feature: 'spoiler-hint',
          };
    }
  }

  if (SPOILER_FORESHADOW.test(scope) && !question && !laughing) {
    return {
      matched: true,
      score: 0.64,
      reason: '先の展開をほのめかす表現',
      feature: 'spoiler-hint',
    };
  }
  return { matched: false, score: 0 };
}

/** Detect information carried over from another participant's stream. */
export function detectPigeon(
  text: string,
  knownNames: string[] = [],
): FeatureResult {
  if (isObviouslySafe(text) || PIGEON_NEGATION.test(text))
    return { matched: false, score: 0 };
  if (PIGEON_EXPLICIT.test(text)) {
    return {
      matched: true,
      score: 0.92,
      reason: '鳩であることを明示した情報の持ち込み',
      feature: 'pigeon-explicit',
    };
  }
  if (QUESTION.test(text) && !/(?:らしい|って)[?？]/u.test(text))
    return { matched: false, score: 0 };
  if (PIGEON_OTHER_STREAM.test(text)) {
    return {
      matched: true,
      score: 0.86,
      reason: '別視点・他配信の情報を持ち込む表現',
      feature: 'pigeon-other-stream',
    };
  }
  if (PIGEON_LOCATION.test(text)) {
    return {
      matched: true,
      score: 0.74,
      reason: '他参加者の位置を伝える表現',
      feature: 'pigeon-location',
    };
  }
  const otherPerson = PIGEON_OTHER_PERSON.exec(text);
  const knownProgress = knownNames.some(
    (name) =>
      name.length > 0 &&
      new RegExp(
        `${escapeRegExp(name)}(?:さん|ちゃん|くん|氏)?(?:が|は|も)(?:もう|既に|すでに|さっき)`,
        'u',
      ).test(text),
  );
  if (
    (otherPerson || knownProgress) &&
    PIGEON_PROGRESS_EVENT.test(
      otherPerson ? text.slice(otherPerson.index) : text,
    )
  ) {
    return {
      matched: true,
      score: 0.72,
      reason: '他参加者の進行状況を伝える表現',
      feature: 'pigeon-progress',
    };
  }
  return { matched: false, score: 0 };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function hasPersonOrRoleTarget(target: TargetMatch): boolean {
  return target.targetType === 'person' || target.targetType === 'role';
}

/** Find a likely person, role, or game-object target without requiring a name list. */
export function detectTarget(
  text: string,
  knownNames: string[] = [],
): TargetMatch {
  const known = knownNames.find(
    (name) => name.length > 0 && text.includes(name),
  );
  if (known) return { matched: true, targetType: 'person', value: known };

  const role = text.match(ROLE_TARGET)?.[0];
  if (role) return { matched: true, targetType: 'role', value: role };
  const pronoun = text.match(PRONOUN_TARGET)?.[0];
  if (pronoun) return { matched: true, targetType: 'person', value: pronoun };
  const personGroup = text.match(PERSON_GROUP_TARGET)?.[0];
  if (personGroup)
    return { matched: true, targetType: 'person', value: personGroup };
  const placeholder = text.match(PLACEHOLDER_TARGET)?.[0];
  if (placeholder)
    return { matched: true, targetType: 'person', value: placeholder };
  const suffix = text.match(NAME_SUFFIX_TARGET)?.[0];
  if (suffix) return { matched: true, targetType: 'person', value: suffix };
  const object = text.match(GAME_OBJECT)?.[0];
  if (object)
    return { matched: true, targetType: 'game-object', value: object };

  return { matched: false, targetType: 'unknown' };
}

export function detectImperative(
  text: string,
  target = detectTarget(text),
): FeatureResult {
  if (isObviouslySafe(text))
    return { matched: false, score: 0, feature: 'safe-context' };

  const commentAudience =
    PEACEKEEPING_META.test(text) ||
    META_TARGET.test(text) ||
    /(?:文句|指示(?:コメ|コメント)?|荒らし|自治).{0,24}(?:やりなよ|しなよ|言うな|やめ)/u.test(
      text,
    );
  if (commentAudience) return { matched: false, score: 0 };

  const tentative = TENTATIVE.test(text);
  if (STRONG_IMPERATIVE.some((pattern) => pattern.test(text))) {
    if (tentative)
      return {
        matched: true,
        score: 0.42,
        reason: '行動誘導の文脈確認候補',
        feature: 'tentative-imperative',
      };
    return {
      matched: true,
      score: 0.88,
      reason: '命令・催促の表現',
      feature: 'imperative',
    };
  }
  if (FRIENDLY_IMPERATIVE.test(text)) {
    return {
      matched: true,
      score: URGENCY.test(text) ? 0.68 : 0.62,
      reason: 'やわらかい命令・催促の表現',
      feature: 'soft-imperative',
    };
  }
  if (FORMAL_IMPERATIVE.test(text)) {
    return {
      matched: true,
      score: 0.72,
      reason: '明示的な命令・催促の表現',
      feature: 'formal-imperative',
    };
  }
  if (SHORT_ACTION_IMPERATIVE.test(text)) {
    return {
      matched: true,
      score: 0.58,
      reason: '短縮した行動指示の表現',
      feature: 'short-imperative',
    };
  }
  if (ACTION_NEGATIVE_QUESTION.test(text)) {
    return {
      matched: true,
      score: 0.62,
      reason: '行動を問いただす表現',
      feature: 'action-negative-question',
    };
  }
  if (
    ACTION_SUGGESTIONS.some((pattern) => pattern.test(text)) ||
    ACTION_ADVICE.test(text)
  ) {
    return {
      matched: true,
      score: 0.42,
      reason: '婉曲的な行動提案',
      feature: 'suggestion-pressure',
    };
  }
  if (PRESSURE_REQUEST.test(text)) {
    return {
      matched: true,
      score: 0.68,
      reason: '頼み込みによる行動要求',
      feature: 'action-pressure',
    };
  }
  if (
    (hasPersonOrRoleTarget(target) && ACTION_NECESSITY.test(text)) ||
    ((hasPersonOrRoleTarget(target) || URGENCY.test(text)) &&
      ACTION_OBLIGATION.test(text))
  ) {
    return {
      matched: true,
      score: 0.42,
      reason: '行動の必要性を示す文脈確認候補',
      feature: 'suggestion-pressure',
    };
  }
  if (SOFT_IMPERATIVE.some((pattern) => pattern.test(text))) {
    const ambiguous =
      /(?:何してんの|何してるんだ|何してるの|それでいいの|大丈夫か|リーダー|船長|^ちゃんとして)/u.test(
        text,
      );
    const requestEnding =
      /(?:して|やって|見て|確認して|共有して|連絡して|報告して|食べて|食って|気づいて|助けて|待って|使って|戻って|行って|乗って|置いて|渡して|入れて)くれ/u.test(
        text,
      );
    const lowConfidence =
      tentative ||
      ambiguous ||
      requestEnding ||
      /(?:やめて|やめる|止めて)/u.test(text);
    return {
      matched: true,
      score:
        requestEnding && URGENCY.test(text)
          ? 0.68
          : lowConfidence
            ? 0.42
            : 0.52,
      reason: lowConfidence
        ? '行動誘導の文脈確認候補'
        : '依頼・助言による行動誘導候補',
      feature:
        requestEnding && URGENCY.test(text)
          ? 'action-pressure'
          : lowConfidence
            ? 'suggestion-pressure'
            : 'soft-imperative',
    };
  }
  return { matched: false, score: 0 };
}

/** Detect terse strategy calls that are specific to PowerPro-style baseball
 * streams. These often omit a verb entirely (for example 「伝令」 or
 * 「内角かな」), so the generic imperative detector cannot identify them. */
export function detectPowerProInstruction(text: string): FeatureResult {
  if (isObviouslySafe(text))
    return { matched: false, score: 0, feature: 'safe-context' };
  if (POWERPRO_DIRECT_TACTIC.test(text) || POWERPRO_TACTIC_CHAIN.test(text)) {
    return {
      matched: true,
      score: 0.68,
      reason: 'パワプロの采配・操作を直接促す表現',
      feature: 'powerpro-direct-tactic',
    };
  }
  if (POWERPRO_LINEUP_CHANGE.some((pattern) => pattern.test(text))) {
    return {
      matched: true,
      score: 0.68,
      reason: 'パワプロの選手起用・打順変更を促す表現',
      feature: 'powerpro-lineup-change',
    };
  }
  if (
    POWERPRO_TERSE_TACTIC.test(text) ||
    POWERPRO_TACTIC_SUGGESTION.test(text)
  ) {
    return {
      matched: true,
      score: 0.58,
      reason: 'パワプロの采配候補を指定する短い表現',
      feature: 'powerpro-terse-tactic',
    };
  }
  return { matched: false, score: 0 };
}

export function detectBlame(
  text: string,
  target = detectTarget(text),
): FeatureResult {
  const standalone = /(?:戦犯|誰が悪い|どっちが悪い)/u.test(text);
  if (
    BLAME_NEGATION.test(text) ||
    VIEWER_GROUP.test(text) ||
    !BLAME_PREDICATE.test(text) ||
    (!standalone && target.targetType === 'game-object')
  )
    return { matched: false, score: 0 };
  if (!standalone && !target.matched) return { matched: false, score: 0 };
  return {
    matched: true,
    score: standalone ? 0.9 : 0.92,
    reason: '責任を特定対象へ押し付ける表現',
    feature: 'blame-predicate',
  };
}

export function detectAbilityAttack(
  text: string,
  target = detectTarget(text),
): FeatureResult {
  if (META_TARGET.test(text) || !ABILITY_NEGATIVE.test(text))
    return { matched: false, score: 0 };
  const explicitSubject =
    /(?:説明|プレイ|操作|判断|戦い方|動き|頭|性格|人間性)/u.test(text);
  const gameOnly =
    /(?:武器|アイテム|装備|敵|ボス|鳥|ドリ|虫|恐竜).{0,8}(?:使えない|下手|弱い)/u.test(
      text,
    );
  if (gameOnly && !target.matched) return { matched: false, score: 0 };
  if (!target.matched && !explicitSubject) return { matched: false, score: 0 };
  if (target.targetType === 'game-object' && !explicitSubject)
    return { matched: false, score: 0 };
  return {
    matched: true,
    score:
      target.targetType === 'person' || target.targetType === 'role'
        ? 0.92
        : 0.78,
    reason: '能力・人格を否定する表現',
    feature: 'ability-negative',
  };
}

export function detectPersonalAttack(
  text: string,
  target = detectTarget(text),
): FeatureResult {
  if (
    META_TARGET.test(text) ||
    !PERSONAL_INSULT.test(text) ||
    target.targetType === 'game-object'
  )
    return { matched: false, score: 0 };
  if (target.targetType === 'person' || target.targetType === 'role') {
    return {
      matched: true,
      score: 0.92,
      reason: '人物を侮辱する表現',
      feature: 'targeted-personal-insult',
    };
  }
  return {
    matched: true,
    score: 0.42,
    reason: '攻撃的な評価の文脈確認候補',
    feature: 'ambiguous-personal-insult',
  };
}

export function detectComparison(
  text: string,
  knownNames: string[] = [],
  target = detectTarget(text, knownNames),
): FeatureResult {
  if (
    (target.targetType !== 'person' && target.targetType !== 'role') ||
    !COMPARISON_PATTERNS.some((pattern) => pattern.test(text))
  )
    return { matched: false, score: 0 };
  return {
    matched: true,
    score: 0.8,
    reason: '他者との比較・交代を促す表現',
    feature: 'comparison',
  };
}

export function detectMetaConflict(text: string): MetaConflictFeatures {
  const peacekeeping = PEACEKEEPING_META.test(text);
  const aggressive = AGGRESSIVE_META.test(text) && !peacekeeping;
  return {
    detected: aggressive || peacekeeping,
    aggressive,
    peacekeeping,
    score: aggressive ? 0.82 : peacekeeping ? 0.25 : 0,
    reasons: [
      ...(aggressive ? ['攻撃的なコメント欄介入'] : []),
      ...(peacekeeping ? ['平和化を促すコメント'] : []),
    ],
  };
}

export function detectComplaint(text: string): FeatureResult {
  const containsGuda = /(?:ぐだぐだ|グダグダ|gdgd)/iu.test(text);
  if (containsGuda && POSITIVE_COMPLAINT_CONTEXT.test(text))
    return { matched: false, score: 0 };
  if (STREAM_STATE_COMPLAINT.test(text)) {
    return {
      matched: true,
      score: 0.52,
      reason: '配信状態への不満',
      feature: 'complaint',
    };
  }
  if (COMPLAINT_SUBJECT.test(text) && COMPLAINT_PREDICATE.test(text)) {
    return {
      matched: true,
      score: 0.56,
      reason: '配信進行・状態への不満',
      feature: 'complaint',
    };
  }
  if (containsGuda) {
    return {
      matched: true,
      score: 0.42,
      reason: '配信進行への不満の文脈確認候補',
      feature: 'tentative-complaint',
    };
  }
  return { matched: false, score: 0 };
}

export function detectSafeContext(text: string): FeatureResult {
  const laughter = /(?:w|ｗ|草|笑)/iu.test(text);
  const question = QUESTION.test(text);
  const obvious = isObviouslySafe(text);
  if (!laughter && !question && !obvious) return { matched: false, score: 0 };
  return {
    matched: true,
    score: obvious ? 1 : 0.35,
    reason: obvious ? '明らかなリアクション' : '笑い・疑問形の文脈',
    feature: obvious ? 'strong-safe-context' : 'safe-context',
  };
}

export function extractFeatures(
  text: string,
  knownNames: string[] = [],
): ExtractedFeatures {
  const target = detectTarget(text, knownNames);
  const questionMatched = QUESTION.test(text);
  return {
    target,
    imperative: detectImperative(text, target),
    powerProInstruction: detectPowerProInstruction(text),
    blame: detectBlame(text, target),
    abilityAttack: detectAbilityAttack(text, target),
    personalAttack: detectPersonalAttack(text, target),
    comparison: detectComparison(text, knownNames, target),
    metaConflict: detectMetaConflict(text),
    complaint: detectComplaint(text),
    safeContext: detectSafeContext(text),
    question: {
      matched: questionMatched,
      score: questionMatched ? 0.2 : 0,
      ...(questionMatched ? { feature: 'question' } : {}),
    },
    spoiler: detectSpoiler(text),
    pigeon: detectPigeon(text, knownNames),
    names: knownNames,
  };
}
