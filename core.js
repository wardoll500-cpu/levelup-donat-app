// Логика магазина без привязки к Telegram: одна и та же для бота и для demo.html.
// handle(userId, event) -> список сообщений { to, text, buttons, html, fileId, refresh }.
// Тексты размечены для parse_mode HTML: всё, что ввёл пользователь, проходит через esc().
(function (root) {
  const num = n => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const money = (n, lang) => num(n) + (lang === 'uz' ? ' so‘m' : ' сум');
  const pick = (lang, ru, uz) => (lang === 'uz' ? uz : ru);
  const btn = (text, data) => ({ text, data });
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const LINE = '━━━━━━━━━━━━━━';
  const REVIEW_MAX = 70;
  // Сообщение из блоков: заголовок, затем блоки через разделитель (пустые пропускаются)
  const card = (title, ...blocks) => [`<b>${title}</b>`, ...blocks.filter(Boolean)].join(`\n${LINE}\n`);
  const grid = (list, size = 2) => list.reduce((rows, b, i) => (i % size ? rows[rows.length - 1].push(b) : rows.push([b]), rows), []);
  const back = lang => btn(pick(lang, '⬅️ Меню', '⬅️ Menyu'), 'menu');
  const oneLine = (s, max) => Array.from(String(s || '').replace(/\s+/g, ' ').trim()).slice(0, max).join('');
  const stars = n => '★'.repeat(n) + '☆'.repeat(5 - n);

  // Шаги заказа и пополнения: что пройдено, что сейчас, что впереди
  function steps(lang, status, topup, fromBalance) {
    const T = (ru, uz) => pick(lang, ru, uz);
    const names = [T('Оформлен', 'Rasmiylashtirildi'), fromBalance ? T('Оплачен с баланса', 'Balansdan to‘landi') : T('Оплата переводом', 'O‘tkazma orqali to‘lov'), T('Проверка', 'Tekshiruv'), topup ? T('Зачисление', 'Balansga tushirish') : T('Выдача', 'Yetkazib berish')];
    if (status === 'rejected') return `✅ ${names[0]}\n❌ ${T('Отклонён', 'Rad etildi')}`;
    if (status === 'cancelled') return `✅ ${names[0]}\n✖️ ${T('Отменён', 'Bekor qilindi')}`;
    const at = status === 'new' ? 1 : status === 'check' ? 2 : 4;
    return names.map((n, i) => `${i < at ? '✅' : i === at ? '⏳' : '▫️'} ${n}`).join('\n');
  }
  const TOPUP_STATUS = { new: ['🧾 ждёт чек', '🧾 chek kutilmoqda'], check: ['⏳ проверяем', '⏳ tekshirilmoqda'], done: ['✅ зачислено', '✅ tushirildi'], rejected: ['❌ отклонено', '❌ rad etildi'], cancelled: ['✖️ отменено', '✖️ bekor qilindi'] };

  // Лучший набор пакетов на бюджет: максимум валюты, при равенстве — дешевле.
  function bestCombo(packs, budget) {
    const STEP = 1000;
    const size = Math.floor(Math.min(budget, 10000000) / STEP);
    const best = [{ units: 0, cost: 0, pick: -1, prev: 0 }];
    for (let b = 1; b <= size; b++) {
      let cur = { units: best[b - 1].units, cost: best[b - 1].cost, pick: -1, prev: b - 1 };
      packs.forEach(([units, price], i) => {
        const need = Math.ceil(price / STEP);
        if (need > b || !units) return; // пакеты без единиц (пропуски) в подбор не входят
        const u = best[b - need].units + units;
        const c = best[b - need].cost + price;
        if (u > cur.units || (u === cur.units && c < cur.cost)) cur = { units: u, cost: c, pick: i, prev: b - need };
      });
      best.push(cur);
    }
    const counts = {};
    for (let b = size; b > 0; b = best[b].prev) {
      if (best[b].pick >= 0) counts[best[b].pick] = (counts[best[b].pick] || 0) + 1;
    }
    return { counts, units: best[size].units, cost: best[size].cost };
  }

  function validTarget(type, s) {
    if (type === 'digits') return /^\d{5,15}$/.test(s);
    if (type === 'idzone') return /^\d{5,12}[ ()]+\d{3,6}\)?$/.test(s);
    if (type === 'code') return true; // код: получателя указывать не нужно
    if (type === 'id') return /^[A-Za-z0-9 ()#_.\-]{3,40}$/.test(s);
    if (type === 'login') return /^[A-Za-z0-9_-]{3,64}$/.test(s); // как требует YuPay
    if (type === 'tag') return /^#[0289PYLQGRJCUV]{3,12}$/i.test(s);
    if (type === 'nick') return /^[A-Za-z0-9_]{3,20}$/.test(s);
    return /^@[A-Za-z0-9_]{5,32}$/.test(s);
  }

  const PLAYERS_MAX = 8;
  const HOUR = 3600000;
  const PROMO_CODE = /^[A-Z0-9_]{3,20}$/;
  const QUESTION_MAX = 500;
  const QUESTION_PAUSE = 30000;
  // Один и тот же игрок, записанный чуть по-разному («1234567 1234» и «1234567(1234)»), даёт один ключ.
  // Ключ короткий, чтобы кнопка уместилась в 64 байта callback_data.
  function playerKey(gameId, target) {
    let h = 0;
    for (const c of `${gameId}|${target.toLowerCase().replace(/[ ()]+/g, ' ').trim()}`) h = (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0;
    return h.toString(36);
  }

  // opts.checkPlayer(gameId, target) -> ник или null, синхронно. Необязателен; настоящий бот его не передаёт,
  // потому что API поставщика нет. Подключать API здесь: вызов станет асинхронным, поэтому придётся
  // сделать async summary() и handle() (или получать ник в bot.js до handle() и отдавать из кэша).
  function createShop(catalog, opts) {
    const now = opts.now || Date.now;
    const adminId = String(opts.adminId);
    const limits = Object.assign({ min: 5000, max: 5000000, presets: [20000, 50000, 100000, 200000] }, catalog.topup);
    const db = opts.db || {};
    // Бонусы выключены, когда все три настройки нулевые: тогда надписи и кнопки о них не показываются
    const loyalty = catalog.referralBonus > 0 || catalog.maxPointsShare > 0 || catalog.levels.some(l => l.cashback > 0);
    db.users = db.users || {};
    db.orders = db.orders || {};
    db.topups = db.topups || {};
    db.promos = db.promos || {}; // КОД -> { bonus, active }
    db.seq = db.seq || 1000; // номера заказов и пополнений общие

    // Старые записи в data.json дополняются новыми полями
    const user = id => {
      const u = db.users[id] || (db.users[id] = { points: 0, spent: 0, step: null, ref: null, bought: false, history: [] });
      u.balance = u.balance || 0;
      u.history = u.history || [];
      u.topups = u.topups || [];
      u.players = u.players || []; // [[gameId, target]], свежие первыми
      u.notify = u.notify === true; // об акциях пишем только тем, кто сам включил
      u.lang = u.lang === 'ru' || u.lang === 'uz' ? u.lang : (opts.lang || 'uz'); // по умолчанию узбекский
      return u;
    };
    const game = id => catalog.games.find(g => g.id === id);
    const level = u => [...catalog.levels].reverse().find(l => u.spent >= l.from);
    const langOf = id => user(id).lang;
    // Перевод для конкретного получателя: T(русский, узбекский)
    const tr = id => (ru, uz) => pick(langOf(id), ru, uz);
    const cash = (id, n) => money(n, langOf(id));
    const unit = (id, g) => pick(langOf(id), g.unit, g.unitUz || g.unit);
    const idLabel = (id, g) => pick(langOf(id), g.idLabel, g.idLabelUz || g.idLabel);
    const lvlName = (id, l) => pick(langOf(id), l.name, l.nameUz || l.name);
    const validAmount = n => Number.isInteger(n) && n >= limits.min && n <= limits.max;

    // Акция дня. Цены считаются только здесь, клиенту не доверяем.
    const activeDeal = () => {
      const d = db.deal, g = d && game(d.gameId), pack = g && g.packs[d.packIndex];
      return pack && d.until > now() && d.price < pack[1] ? d : null;
    };
    const isDeal = (g, i) => { const d = activeDeal(); return !!d && d.gameId === g.id && d.packIndex === i; };
    const packsNow = g => g.packs.map(([units, price, label], i) => [units, isDeal(g, i) ? activeDeal().price : price, ...(label ? [label] : [])]);
    // Позиция заказа: [единиц, цена, количество, название пакета]
    const item = (p, n) => p[2] ? [p[0], p[1], n, p[2]] : [p[0], p[1], n];
    const packIndex = (g, units, label) => g.packs.findIndex(p => label ? p[2] === label : p[0] === units);
    // Те же пакеты по нынешним ценам; null, если какого-то пакета больше нет
    const reprice = (g, items) => {
      const packs = packsNow(g);
      const out = items.map(([units, , n, label]) => { const i = packIndex(g, units, label); return i < 0 ? null : item(packs[i], n); });
      return out.every(Boolean) ? out : null;
    };
    const dealLine = (id, g) => {
      const d = activeDeal();
      if (!d || d.gameId !== g.id) return '';
      const [units, price] = g.packs[d.packIndex], T = tr(id), hours = Math.max(1, Math.ceil((d.until - now()) / HOUR));
      return `🔥 ${T('Акция дня', 'Kun aksiyasi')}: ${esc(g.packs[d.packIndex][2] || `${units} ${unit(id, g)}`)} — ${num(price)} → <b>${cash(id, d.price)}</b> (${T(`ещё ${hours} ч`, `yana ${hours} soat`)})`;
    };
    const packButtons = (id, g, prefix) => grid(packsNow(g).map(([units, price], i) => btn(`${isDeal(g, i) ? '🔥 ' : ''}${g.packs[i][2] || `${units} ${g.short || unit(id, g)}`} · ${num(price)}`, `${prefix}:${i}`)));
    const packCard = (id, g, ...extra) => card(esc(g.title), ...extra, dealLine(id, g), tr(id)(`Выберите пакет (${esc(g.unit)}).\nЦены в сумах.`, `Paketni tanlang (${esc(unit(id, g))}).\nNarxlar so‘mda.`));

    const helpBtn = id => ({ text: tr(id)('🆘 Помощь', '🆘 Yordam'), url: 'https://t.me/asdb210' });
    const menuButtons = id => { const T = tr(id); return [
      [btn(T('🛒 Купить донат', '🛒 Donat olish'), 'shop'), btn(T('🎁 Подарить', '🎁 Sovg‘a qilish'), 'gift')],
      [btn(T('🧮 По бюджету', '🧮 Summaga qarab'), 'budget'), btn(T('👛 Кошелёк', '👛 Hamyon'), 'wallet')],
      [btn(T('⭐ Отзывы', '⭐ Fikrlar'), 'reviews'), ...(loyalty ? [btn(T('🏆 Мой уровень', '🏆 Darajam'), 'me')] : [])],
      [...(catalog.referralBonus > 0 ? [btn(T('👥 Позвать друга', '👥 Do‘st chaqirish'), 'ref')] : []), btn(T('🌐 O‘zbekcha', '🌐 Русский'), 'lang')],
      [btn(T('📌 Мои игроки', '📌 Saqlangan o‘yinchilar'), 'players'), user(id).notify ? btn(T('🔕 Не писать об акциях', '🔕 Aksiya xabarlarini o‘chirish'), 'sub:0') : btn(T('🔔 Сообщать об акциях', '🔔 Aksiyalardan xabar berish'), 'sub:1')],
      [btn(T('🎟 Промокод', '🎟 Promokod'), 'promo'), helpBtn(id)]
    ]; };
    const fullMenu = id => {
      const u = user(id), T = tr(id);
      return { to: id, text: card(`🎮 ${esc(catalog.shopName)}`, `👛 ${T('Баланс', 'Balans')}: <b>${cash(id, u.balance)}</b>${loyalty ? `\n💎 ${T('Баллы', 'Ballar')}: <b>${num(u.points)}</b>` : ''}`, T('Что делаем?', 'Nima qilamiz?')), buttons: menuButtons(id) };
    };
    // Старт и «меню»: только магазин, помощь и язык
    const startButtons = id => { const T = tr(id); return [
      [btn(T('Открыть магазин', 'Do‘kon ochish'), 'openshop')],
      [{ text: T('Помощь', 'Yordam'), url: 'https://t.me/asdb210' }],
      [btn(T('O‘zbekcha', 'Русский'), 'lang')],
      [{ text: T('🌐 Наш сайт', '🌐 Bizning sayt'), url: `https://wardoll500-cpu.github.io/levelup-donat-app/shop/${T('ru/', '')}` }]
    ]; };
    const menu = (id, name) => {
      const T = tr(id), who = name ? `, ${esc(oneLine(name, 32))}` : '';
      return { to: id, text: T(`Добро пожаловать в LevelUp${who}!\n\nОткройте магазин или воспользуйтесь кнопками ниже.`, `LevelUp ga yana xush kelibsiz${who}!\n\nDo‘konni oching yoki quyidagi tugmalardan foydalaning.`), buttons: startButtons(id) };
    };
    const welcome = (id, name) => menu(id, name);

    const gameList = (id, prefix, title) => ({ to: id, text: card(title, tr(id)('Выберите игру 👇', 'O‘yinni tanlang 👇')), buttons: [
      ...grid(catalog.games.map(g => btn(g.title, `${prefix}:${g.id}`))), [back(langOf(id))]
    ] });

    const itemsText = (id, g, items) => items.map(([units, price, n, label]) => `▫️ ${n} × ${label ? esc(label) : `${units} ${esc(unit(id, g))}`} — ${cash(id, price * n)}`).join('\n');
    const totalUnits = items => items.reduce((s, [units, , n]) => s + units * n, 0);
    const what = (id, g, items) => items.some(i => i[3]) ? items.map(i => `${i[2] > 1 ? `${i[2]} × ` : ''}${esc(i[3])}`).join(', ') : `${totalUnits(items)} ${esc(unit(id, g))}`;
    const totalSum = items => items.reduce((s, [, price, n]) => s + price * n, 0);
    const maxPoints = (u, sum) => Math.min(u.points, Math.floor(sum * catalog.maxPointsShare));

    // Пока ждём чек, это напоминание заменяет любые другие разделы
    // Перед реквизитами: важное предупреждение о точной сумме; реквизиты открываются после «Понятно»
    const reqCache = new Map();
    let skipGate = false; // пополнение из приложения: предупреждение и реквизиты уже показаны там
    function gate(id, no, sum, msgs) {
      if (skipGate) return msgs;
      const T = tr(id);
      reqCache.set(String(no), msgs[0]);
      return [{ to: id, refresh: true, text: card(T('Важно перед оплатой', 'To‘lovdan oldin muhim'),
        T(`Переведите <b>ровно ${cash(id, sum)}</b>: ни больше, ни меньше, до последней цифры.`, `Aynan <b>${cash(id, sum)}</b> o‘tkazing: ko‘p ham, kam ham emas, oxirgi raqamigacha.`),
        T('Оплата проверяется по сумме. Если сумма будет другой, платёж может не засчитаться автоматически, и деньги придётся искать вручную.', 'To‘lov summa bo‘yicha tekshiriladi. Summa boshqacha bo‘lsa, to‘lov avtomatik hisobga olinmasligi va pulni qo‘lda qidirishga to‘g‘ri kelishi mumkin.')),
        buttons: [[btn(T('Понятно, показать реквизиты', 'Tushunarli, rekvizitlarni ko‘rsatish'), `reqs:${no}`)], [btn(T('Отменить', 'Bekor qilish'), `cancel:${no}`)]] }];
    }
    function pending(id, u) {
      const { no, topup } = u.step, T = tr(id);
      const rec = (topup ? db.topups : db.orders)[no];
      const what = topup ? T(`У вас неоплаченный счёт: пополнение №${no}`, `To‘lanmagan hisob bor: to‘ldirish №${no}`) : T(`У вас неоплаченный заказ №${no}`, `To‘lanmagan buyurtma bor: №${no}`);
      return { to: id, text: card(T('⏳ Ждём чек', '⏳ Chek kutilmoqda'), `${what}\n${T('Сумма', 'Summa')}: <b>${cash(id, rec.pay === undefined ? rec.amount : rec.pay)}</b>\n${T('Карта', 'Karta')}: <code>${esc(catalog.payCard)}</code>`, T('Пришлите скриншот чека или отмените.', 'Chek skrinshotini yuboring yoki bekor qiling.')),
        buttons: [[btn(topup ? T('✖️ Отменить пополнение', '✖️ To‘ldirishni bekor qilish') : T('✖️ Отменить заказ', '✖️ Buyurtmani bekor qilish'), `cancel:${no}`)], [helpBtn(id)]] };
    }

    const cancelBtn = id => btn(tr(id)('✖️ Отмена', '✖️ Bekor qilish'), 'menu');

    function askTarget(id, u, gameId, items, gift) {
      if (game(gameId).idType === 'code') { // код придёт в чат, получателя не спрашиваем
        u.step = { name: gift ? 'note' : 'confirm', gameId, items, gift, note: '', target: '—' };
        return gift ? { to: id, text: tr(id)('💌 Напишите короткое поздравление для открытки:', '💌 Tabriknoma uchun qisqa tabrik yozing:') } : summary(id, u);
      }
      const g = game(gameId), T = tr(id);
      items = reprice(g, items) || items;
      u.step = { name: 'target', gameId, items, gift };
      return { to: id, text: card(esc(g.title), itemsText(id, g, items), `${gift ? T('🎁 Данные <b>ДРУГА</b>.\n', '🎁 <b>DO‘STINGIZ</b> ma’lumoti.\n') : ''}✍️ ${T('Отправьте', 'Yuboring')}: ${esc(idLabel(id, g))}`), buttons: [[cancelBtn(id)]] };
    }

    // Подтверждение заказа. Ничего не списывается, пока пользователь не нажал кнопку.
    function summary(id, u) {
      const s = u.step, g = game(s.gameId), T = tr(id);
      s.draft = db.draft = (db.draft || 0) + 1; // кнопка списания действует только для этого черновика
      s.items = reprice(g, s.items) || s.items; // в s.items всегда то, что пользователь видит сейчас
      const sum = totalSum(s.items), usable = maxPoints(u, sum);
      const payCard = btn(T('💳 Картой', '💳 Karta orqali'), 'order:0'), payBal = btn(T('👛 С баланса', '👛 Balansdan'), `bal:0:${s.draft}`);
      const main = u.balance >= sum ? (s.pay === 'balance' ? [payBal, payCard] : [payCard, payBal]) : [payCard];
      const rows = [main];
      if (usable > 0) {
        const row = [btn(T('💎 Картой + баллы', '💎 Karta + ball'), 'order:1')];
        if (u.balance >= sum - usable) row.push(btn(T('💎 Баланс + баллы', '💎 Balans + ball'), `bal:1:${s.draft}`));
        rows.push(row);
      }
      const short = u.balance < sum - usable;
      rows.push(short ? [btn(T('➕ Пополнить', '➕ To‘ldirish'), 'topup'), cancelBtn(id)] : [cancelBtn(id)]);
      return { to: id, text: card(T('🛒 Проверьте заказ', '🛒 Buyurtmani tekshiring'),
        `<b>${esc(g.title)}</b>\n${itemsText(id, g, s.items)}${g.region === 'us' ? `\n🇺🇸 ${T('Регион: только США. Подходит для американского аккаунта.', 'Mintaqa: faqat AQSH. Amerika akkaunti uchun mos.')}` : ''}`,
        g.idType === 'code' ? `🔑 ${T('Код придёт в этот чат', 'Kod shu chatga keladi')}${s.gift ? `\n🎁 ${T('Открытка', 'Tabriknoma')}: «${esc(s.note)}»` : ''}` : `👤 ${T('Получатель', 'Qabul qiluvchi')}: <code>${esc(s.target)}</code>\n${playerLine(id, g, s.target)}${s.gift ? `\n🎁 ${T('Открытка', 'Tabriknoma')}: «${esc(s.note)}»` : ''}`,
        `💰 ${T('Итого', 'Jami')}: <b>${cash(id, sum)}</b>${usable > 0 ? `\n💎 ${T('С баллами', 'Ball bilan')}: <b>${cash(id, sum - usable)}</b> (−${num(usable)})` : ''}\n👛 ${T('Баланс', 'Balans')}: ${cash(id, u.balance)}${short && s.pay === 'balance' ? T('\n⚠️ На балансе не хватает средств.', '\n⚠️ Balansda mablag‘ yetarli emas.') : ''}`), buttons: rows };
    }

    // Ник показываем только тот, что вернула проверка. Без неё просим перепроверить ID.
    function playerLine(id, g, target) {
      const T = tr(id);
      if (opts.checkPlayer) {
        try {
          const nick = opts.checkPlayer(g.id, target);
          return nick ? `🎮 ${T('Ник', 'Nik')}: <b>${esc(nick)}</b>` : T('⚠️ Игрок не найден. Проверьте ID.', '⚠️ O‘yinchi topilmadi. ID ni tekshiring.');
        } catch (e) { /* проверка недоступна: не утверждаем, что игрока нет */ }
      }
      return T('🔎 Перепроверьте ID получателя перед оплатой.', '🔎 To‘lovdan oldin qabul qiluvchi ID sini qayta tekshiring.');
    }

    function rememberPlayer(u, gameId, target) {
      const key = playerKey(gameId, target);
      u.players = [[gameId, target], ...u.players.filter(([g, t]) => playerKey(g, t) !== key)].slice(0, PLAYERS_MAX);
    }
    const findPlayer = (u, key) => u.players.find(([g, t]) => game(g) && playerKey(g, t) === key);

    function playersView(id, u) {
      const T = tr(id);
      const rows = u.players.filter(([g]) => game(g)).map(([g, t]) => [btn(`${game(g).title} · ${t}`, `use:${playerKey(g, t)}`), btn(T('🗑 Удалить', '🗑 O‘chirish'), `del:${playerKey(g, t)}`)]);
      return { to: id, text: card(T('📌 Мои игроки', '📌 Saqlangan o‘yinchilar'), rows.length ? T('Нажмите на игрока, чтобы выбрать пакет 👇', 'Paket tanlash uchun o‘yinchini bosing 👇') : T('Пока пусто. ID сохранится после первого заказа.', 'Hozircha bo‘sh. ID birinchi buyurtmadan keyin saqlanadi.')), buttons: [...rows, [back(langOf(id))]] };
    }

    // «Повторить»: те же пакеты по нынешним ценам, дальше обычное подтверждение
    function repeatOrder(id, u, no) {
      const o = db.orders[no], T = tr(id);
      if (!o || o.userId !== id || o.status !== 'done') return [menu(id)];
      const g = game(o.gameId), items = g && reprice(g, o.items);
      if (!items) return [{ to: id, text: T('Этот пакет больше не продаётся. Выберите другой.', 'Bu paket endi sotilmaydi. Boshqasini tanlang.') }, menu(id)];
      u.step = { name: 'confirm', gameId: g.id, items, target: o.target, gift: !!o.gift, note: o.note || '' };
      return [summary(id, u)];
    }

    // Команда владельца: /deal игра номер_пакета цена часы | /deal off
    function setDeal(id, args) {
      if (id !== adminId) return [{ to: id, text: tr(id)('Нет доступа.', 'Ruxsat yo‘q.') }];
      const reply = text => [{ to: id, text }];
      const usage = `Формат: /deal игра номер_пакета цена часы\nили /deal off\nИгры: ${catalog.games.map(g => g.id).join(', ')}`;
      if (args.length === 1 && args[0] === 'off') {
        const had = !!activeDeal();
        db.deal = null;
        return reply(had ? 'Акция выключена.' : 'Активной акции нет.');
      }
      if (args.length !== 4) return reply(usage);
      const [gameId, packNo, price, hours] = args;
      const g = game(gameId), int = s => (/^\d+$/.test(s) ? Number(s) : NaN);
      if (!g) return reply(`Нет такой игры.\n${usage}`);
      const i = int(packNo) - 1, pack = g.packs[i];
      if (!pack) return reply(`Номер пакета — от 1 до ${g.packs.length}.`);
      if (!(int(price) >= 1000 && int(price) < pack[1])) return reply(`Цена акции — целое число от 1 000 и меньше обычной (${money(pack[1])}).`);
      if (!(int(hours) >= 1 && int(hours) <= 720)) return reply('Часы — целое число от 1 до 720.');
      const deal = db.deal = { gameId: g.id, packIndex: i, price: int(price), until: now() + int(hours) * HOUR };
      const fans = Object.keys(db.users).filter(uid => user(uid).notify);
      // live() проверяется перед самой отправкой: рассылка идёт не мгновенно
      const news = fans.map(uid => {
        const T = tr(uid);
        return { to: uid, broadcast: true, live: () => user(uid).notify && db.deal === deal && !!activeDeal(),
          text: card(esc(g.title), dealLine(uid, g)),
          buttons: [[btn(T('🛒 Купить', '🛒 Sotib olish'), `g:${g.id}`), btn(T('🔕 Не писать об акциях', '🔕 Aksiya xabarlarini o‘chirish'), 'sub:0')]] };
      });
      return [...reply(`🔥 Акция включена на ${int(hours)} ч: ${esc(g.title)}, ${esc(pack[2] || `${pack[0]} ${g.unit}`)} за ${money(deal.price)} вместо ${money(pack[1])}.\n⚠️ Скидка может привести к убытку: проверьте закупочную цену. Количество не ограничено, баллы и кэшбэк действуют сверх скидки.\nПолучателей рассылки: ${fans.length}.`), ...news];
    }

    // ── промокоды блогеров: привязка один раз и только до первого выполненного заказа ──
    function attachPromo(id, u, raw) {
      const T = tr(id), code = String(raw || '').trim().toUpperCase();
      const no = (ru, uz) => ({ ok: false, msg: { to: id, text: T(ru, uz), buttons: [[back(langOf(id))]] } });
      if (u.promo) return no(`Промокод уже привязан: <b>${esc(u.promo)}</b>. Сменить его нельзя.`, `Promokod allaqachon biriktirilgan: <b>${esc(u.promo)}</b>. Uni almashtirib bo‘lmaydi.`);
      if (u.bought) return no('Промокод можно ввести только до первого выполненного заказа.', 'Promokodni faqat birinchi bajarilgan buyurtmagacha kiritish mumkin.');
      const promo = PROMO_CODE.test(code) && db.promos[code];
      if (!promo || !promo.active) return no('Такой промокод не найден или больше не действует.', 'Bunday promokod topilmadi yoki endi amal qilmaydi.');
      u.promo = code;
      u.promoBonus = promo.bonus; // обещанный бонус не меняется, даже если код потом изменят или выключат
      const bonus = loyalty && promo.bonus ? T(`\nПосле первого выполненного заказа: <b>+${num(promo.bonus)}</b> баллов.`, `\nBirinchi bajarilgan buyurtmadan so‘ng: <b>+${num(promo.bonus)}</b> ball.`) : '';
      return { ok: true, msg: { to: id, text: T(`🎟 Промокод <b>${code}</b> принят.`, `🎟 <b>${code}</b> promokodi qabul qilindi.`) + bonus, buttons: [[back(langOf(id))]] } };
    }

    function promoCommand(id, args) {
      if (id !== adminId) return [{ to: id, text: tr(id)('Нет доступа.', 'Ruxsat yo‘q.') }];
      const reply = text => [{ to: id, text }];
      const usage = 'Формат:\n/promo add КОД [бонусные_баллы]\n/promo off КОД\n/promo list\nКод: 3–20 латинских букв, цифр или _';
      const [action, raw, bonus = '0'] = args, code = String(raw || '').toUpperCase();
      if (action === 'list' && args.length === 1) {
        const users = Object.entries(db.users), done = Object.values(db.orders).filter(o => o.status === 'done');
        const lines = Object.entries(db.promos).map(([c, p]) => {
          const ids = new Set(users.filter(([, x]) => x.promo === c).map(([uid]) => uid));
          const orders = done.filter(o => ids.has(o.userId));
          return `<b>${c}</b>${p.active ? '' : ' (выкл)'} · бонус ${num(p.bonus)}\nклиентов: ${ids.size} · выполнено заказов: ${orders.length} · выручка: ${money(orders.reduce((s, o) => s + o.pay, 0))}`;
        });
        if (!lines.length) return reply('Промокодов пока нет.');
        // частями: одно сообщение Telegram не длиннее 4096 символов
        return grid(lines, 20).map(part => ({ to: id, text: part.join('\n') }));
      }
      if (action === 'add' && (args.length === 2 || args.length === 3)) {
        if (!PROMO_CODE.test(code) || !/^\d{1,6}$/.test(bonus)) return reply(usage);
        db.promos[code] = { bonus: Number(bonus), active: true };
        return reply(`Промокод <b>${code}</b> включён, бонус: ${num(Number(bonus))}.${loyalty ? '' : ' Баллы сейчас выключены и не начисляются.'}\nСсылка: https://t.me/${esc(opts.botName || 'YOUR_BOT')}?start=promo_${code}`);
      }
      if (action === 'off' && args.length === 2) {
        if (!PROMO_CODE.test(code) || !db.promos[code]) return reply('Такого промокода нет.');
        db.promos[code].active = false;
        return reply(`Промокод <b>${code}</b> выключен. Уже привязавшие его клиенты остаются в статистике и получат бонус.`);
      }
      return reply(usage);
    }

    // ── поддержка. Режим вопроса хранится отдельно от step: неоплаченный заказ и чек не сбиваются ──
    function startHelp(id, u) {
      const T = tr(id);
      u.ask = true;
      return { to: id, text: card(T('Помощь', 'Yordam'), T(`Напишите вопрос одним сообщением (до ${QUESTION_MAX} символов).`, `Savolingizni bitta xabarda yozing (${QUESTION_MAX} belgigacha).`)), buttons: [[btn(T('Отмена', 'Bekor qilish'), 'hc')]] };
    }
    const afterHelp = (id, u) => (u.step && u.step.name === 'receipt' ? pending(id, u) : menu(id));

    function sendQuestion(id, u, text, name) {
      const T = tr(id), cancel = [[btn(T('✖️ Отмена', '✖️ Bekor qilish'), 'hc')]];
      const length = Array.from(text).length;
      if (!length) return [{ to: id, text: T('Напишите вопрос текстом.', 'Savolni matn bilan yozing.'), buttons: cancel }];
      if (length > QUESTION_MAX) return [{ to: id, text: T(`⚠️ Слишком длинно: ${length} из ${QUESTION_MAX} символов.`, `⚠️ Juda uzun: ${QUESTION_MAX} belgidan ${length} ta.`), buttons: cancel }];
      const wait = u.askedAt + QUESTION_PAUSE - now();
      if (wait > 0) return [{ to: id, text: T(`⏳ Следующий вопрос можно отправить через ${Math.ceil(wait / 1000)} сек.`, `⏳ Keyingi savolni ${Math.ceil(wait / 1000)} soniyadan so‘ng yuborish mumkin.`), buttons: cancel }];
      u.ask = false;
      u.askedAt = now();
      const waiting = u.step && u.step.name === 'receipt' ? T('\nЗаказ или счёт всё ещё ждёт чек.', '\nBuyurtma yoki hisob hali chek kutyapti.') : '';
      return [
        { to: id, text: T('📨 Вопрос отправлен. Ответ придёт в этот чат.', '📨 Savol yuborildi. Javob shu chatga keladi.') + waiting, buttons: [[back(langOf(id))]] },
        { to: adminId, text: card('❓ АДМИН: вопрос клиента', `👤 ${esc(oneLine(name, 32) || 'без имени')} · id <code>${id}</code>`, esc(text)), buttons: [[btn('✍️ Ответить', `reply:${id}`)]] }
      ];
    }

    function sendAnswer(id, u, text) {
      const to = u.replyTo;
      if (!text) return [{ to: id, text: 'Ответ нужно написать текстом.', buttons: [[btn('✖️ Отмена', 'rc')]] }];
      u.replyTo = null;
      const T = tr(to);
      return [
        { to, text: card(T('💬 Ответ поддержки', '💬 Qo‘llab-quvvatlash javobi'), esc(Array.from(text).slice(0, 3000).join(''))), buttons: [[helpBtn(to), back(langOf(to))]] },
        { to: id, text: `Ответ отправлен клиенту <code>${to}</code>.` }
      ];
    }

    function adminOrder(o, fileId) {
      const g = game(o.gameId), paid = o.method === 'balance';
      return { to: adminId, fileId, text: card(`🔔 АДМИН: заказ №${o.no}`,
        `<b>${esc(g.title)}</b>: ${what(adminId, g, o.items)}\n👤 Получатель: <code>${esc(o.target)}</code>`,
        paid ? `👛 Оплачен с баланса: <b>${money(o.pay)}</b>` : `💰 Должно прийти: <b>${money(o.pay)}</b>\n⚠️ Проверьте поступление в банке, скриншот легко подделать.`),
        buttons: [...(g.idType === 'code' ? [[btn('✍️ Отправить код клиенту', `reply:${o.userId}`)]] : []), ...(paid ? [] : [[btn('⚡ Деньги пришли, выдать авто', `adm:auto:${o.no}`)]]), [btn(paid ? '✅ Выдал' : '✅ Оплата есть, выдал', `adm:ok:${o.no}`), btn('❌ Отклонить', `adm:no:${o.no}`)]] };
    }

    function createOrder(id, u, usePoints, method) {
      const s = u.step;
      if (!s || s.name !== 'confirm') return [menu(id)];
      const g = game(s.gameId), T = tr(id), lang = langOf(id);
      // Цена могла измениться после подтверждения (акция началась или кончилась): показываем заказ заново
      const items = reprice(g, s.items);
      if (!items) { u.step = null; return [{ to: id, text: T('Этот пакет больше не продаётся. Выберите другой.', 'Bu paket endi sotilmaydi. Boshqasini tanlang.') }, menu(id)]; }
      if (items.some(([, price], i) => price !== s.items[i][1])) return [{ to: id, text: T('⚠️ Цена изменилась. Ничего не списано, проверьте заказ ещё раз.', '⚠️ Narx o‘zgardi. Hech narsa yechilmadi, buyurtmani qayta tekshiring.') }, summary(id, u)];
      const sum = totalSum(s.items);
      const points = usePoints ? maxPoints(u, sum) : 0;
      const pay = sum - points;
      if (method === 'balance' && !(u.balance >= pay)) {
        return [{ to: id, text: card(T('👛 Не хватает средств', '👛 Mablag‘ yetarli emas'), `${T('Нужно', 'Kerak')}: <b>${cash(id, pay)}</b>\n${T('На балансе', 'Balansda')}: ${cash(id, u.balance)}`), buttons: [[btn(T('➕ Пополнить', '➕ To‘ldirish'), 'topup'), back(lang)]] }];
      }
      u.points -= points; // резервируем; при отмене вернём
      if (method === 'balance') u.balance -= pay;
      const no = String(++db.seq);
      const o = db.orders[no] = { no, userId: id, gameId: s.gameId, items: s.items, target: s.target, gift: s.gift, note: s.note || '', sum, points, pay, method, status: method === 'balance' ? 'check' : 'new', at: now() };
      u.history.push(no);
      if (!s.gift && game(s.gameId).idType !== 'code') rememberPlayer(u, s.gameId, s.target);
      const head = `<b>${esc(g.title)}</b>\n${itemsText(id, g, o.items)}`;
      const orderTitle = T(`🧾 Заказ №${no}`, `🧾 Buyurtma №${no}`);
      if (method === 'balance') {
        u.step = null;
        return [
          { to: id, refresh: true, text: card(orderTitle, head, `👛 ${T('Списано', 'Yechildi')}: <b>${cash(id, pay)}</b>\n${T('Остаток', 'Qoldiq')}: ${cash(id, u.balance)}`, steps(lang, 'check', false, true)), buttons: [[back(lang)]] },
          adminOrder(o)
        ];
      }
      u.step = { name: 'receipt', no };
      return gate(id, no, pay, [{ to: id, refresh: true, text: card(orderTitle, head, `💰 ${T('К оплате', 'To‘lov summasi')}: <b>${cash(id, pay)}</b>\n💳 ${T('Карта', 'Karta')}: <code>${esc(catalog.payCard)}</code>`, steps(lang, 'new'), T('📎 После перевода пришлите скриншот чека.', '📎 O‘tkazmadan so‘ng chek skrinshotini yuboring.')), buttons: [[btn(T('✖️ Отменить заказ', '✖️ Buyurtmani bekor qilish'), `cancel:${no}`)]] }]);
    }

    function createTopup(id, u, amount) {
      const T = tr(id), lang = langOf(id);
      if (!validAmount(amount)) return [{ to: id, text: T(`⚠️ Сумма пополнения — целое число от ${cash(id, limits.min)} до ${cash(id, limits.max)}.`, `⚠️ To‘ldirish summasi ${cash(id, limits.min)} dan ${cash(id, limits.max)} gacha butun son bo‘lishi kerak.`), buttons: [[cancelBtn(id)]] }];
      const no = String(++db.seq);
      db.topups[no] = { no, userId: id, amount, status: 'new' };
      u.topups.push(no);
      u.step = { name: 'receipt', no, topup: true };
      return gate(id, no, amount, [{ to: id, refresh: true, text: card(T(`➕ Пополнение №${no}`, `➕ To‘ldirish №${no}`), `💰 ${T('Переведите', 'O‘tkazing')}: <b>${cash(id, amount)}</b>\n💳 ${T('Карта', 'Karta')}: <code>${esc(catalog.payCard)}</code>`, steps(lang, 'new', true), T('📎 После перевода пришлите скриншот чека.', '📎 O‘tkazmadan so‘ng chek skrinshotini yuboring.')), buttons: [[btn(T('✖️ Отменить пополнение', '✖️ To‘ldirishni bekor qilish'), `cancel:${no}`)]] }]);
    }

    // Возвращает то, что было списано при оформлении. Вызывать только при смене статуса.
    function refund(order) {
      const u = user(order.userId);
      u.points += order.points;
      if (order.method === 'balance') u.balance += order.pay;
    }

    function gotReceipt(id, u, fileId) {
      const s = u.step;
      const rec = s && s.name === 'receipt' && (s.topup ? db.topups : db.orders)[s.no];
      const T = tr(id), lang = langOf(id);
      if (!rec || rec.status !== 'new') return [{ to: id, text: T('Чек сейчас не нужен. Сначала оформите заказ или пополнение.', 'Hozir chek kerak emas. Avval buyurtma yoki to‘ldirishni rasmiylashtiring.'), buttons: [[back(lang)]] }];
      rec.status = 'check';
      u.step = null;
      if (s.topup) {
        return [
          { to: id, refresh: true, text: card(T('⏳ Чек получен', '⏳ Chek qabul qilindi'), `${T('Пополнение', 'To‘ldirish')} №${rec.no}: <b>${cash(id, rec.amount)}</b>`, steps(lang, 'check', true)), buttons: [[back(lang)]] },
          { to: adminId, fileId, text: card(`🔔 АДМИН: пополнение №${rec.no}`, `💰 Должно прийти: <b>${money(rec.amount)}</b>\n⚠️ Проверьте поступление в банке, скриншот легко подделать.`),
            buttons: [[btn('✅ Деньги пришли', `adm:tok:${rec.no}`), btn('❌ Отклонить', `adm:tno:${rec.no}`)]] }
        ];
      }
      return [
        { to: id, refresh: true, text: card(T('⏳ Чек получен', '⏳ Chek qabul qilindi'), T(`Проверяем оплату по заказу №${rec.no}.`, `№${rec.no} buyurtma to‘lovini tekshiryapmiz.`), steps(lang, 'check')), buttons: [[back(lang)]] },
        adminOrder(rec, fileId)
      ];
    }

    function adminTopup(id, action, no) {
      const t = db.topups[no];
      if (!t || t.status !== 'check') return [{ to: id, text: `Пополнение №${esc(no)} уже обработано или не найдено.` }];
      const u = user(t.userId), T = tr(t.userId), lang = langOf(t.userId);
      if (action === 'tno') {
        t.status = 'rejected';
        return [
          { to: t.userId, refresh: true, text: card(T(`❌ Пополнение №${no}`, `❌ To‘ldirish №${no}`), T('Перевод не найден, баланс не изменён. Напишите в поддержку.', 'O‘tkazma topilmadi, balans o‘zgarmadi. Qo‘llab-quvvatlashga yozing.'), steps(lang, 'rejected', true)), buttons: [[back(lang)]] },
          { to: id, text: `Пополнение №${no} отклонено.` }
        ];
      }
      t.status = 'done';
      u.balance += t.amount; // пополнение — не покупка: ни кэшбэка, ни уровня
      return [
        { to: t.userId, refresh: true, text: card(T(`✅ Пополнение №${no}`, `✅ To‘ldirish №${no}`), `${T('Зачислено', 'Tushirildi')}: <b>${cash(t.userId, t.amount)}</b>\n👛 ${T('Баланс', 'Balans')}: <b>${cash(t.userId, u.balance)}</b>`, steps(lang, 'done', true)), buttons: [[btn(T('🛒 Купить донат', '🛒 Donat olish'), 'shop'), back(lang)]] },
        { to: id, text: `Пополнение №${no} зачислено.` }
      ];
    }

    function adminAction(id, action, no) {
      if (id !== adminId) return [{ to: id, text: 'Нет доступа.' }];
      if (action === 'tok' || action === 'tno') return adminTopup(id, action, no);
      if (action !== 'ok' && action !== 'no' && action !== 'auto') return [{ to: id, text: 'Неизвестное действие.' }];
      const o = db.orders[no];
      if (!o || o.status !== 'check') return [{ to: id, text: `Заказ №${esc(no)} уже обработан или не найден.` }];
      const u = user(o.userId), g = game(o.gameId), paid = o.method === 'balance';
      if (o.auto && o.auto.state === 'running') return [{ to: id, text: `Заказ №${esc(no)} сейчас выдаётся автоматически, подождите.` }];
      if (action === 'auto') {
        if (o.auto) return [{ to: id, text: `По заказу №${esc(no)} автовыдача уже пробовалась, выдайте вручную.` }];
        o.paidOk = true;
        return [{ to: id, text: `Заказ №${no}: оплата отмечена. Если товар подключён к YuPay, он выдастся сам; если нет — выдайте вручную и нажмите кнопку выдачи.` }];
      }
      const c = o.userId, T = tr(c), lang = langOf(c);
      if (action === 'no') {
        o.status = 'rejected';
        refund(o);
        const returned = [paid ? T(`👛 ${cash(c, o.pay)} вернулись на баланс.`, `👛 ${cash(c, o.pay)} balansga qaytarildi.`) : '', o.points ? `💎 ${T('Баллы возвращены', 'Ballar qaytarildi')}: ${num(o.points)}.` : ''].filter(Boolean).join('\n');
        return [
          { to: o.userId, refresh: true, text: card(T(`❌ Заказ №${no}`, `❌ Buyurtma №${no}`), `${paid ? T('Заказ отклонён.', 'Buyurtma rad etildi.') : T('Оплата не найдена.', 'To‘lov topilmadi.')} ${T('Напишите в поддержку.', 'Qo‘llab-quvvatlashga yozing.')}`, returned, steps(lang, 'rejected')), buttons: [[back(lang)]] },
          { to: id, text: `Заказ №${no} отклонён.` }
        ];
      }
      o.status = 'done';
      const cashback = Math.floor(o.pay * level(u).cashback);
      const before = level(u).name;
      u.points += cashback;
      u.spent += o.pay;
      const promoBonus = loyalty && !u.bought && u.promo ? u.promoBonus || 0 : 0; // только за первый выполненный заказ
      u.points += promoBonus;
      const promoLine = promoBonus ? `\n🎟 ${T(`Бонус по промокоду: +${num(promoBonus)} баллов`, `Promokod bonusi: +${num(promoBonus)} ball`)}` : '';
      const levelUp = loyalty && level(u).name !== before ? `\n🏆 ${T('Новый уровень', 'Yangi daraja')}: <b>${esc(lvlName(c, level(u)))}</b>!` : '';
      const out = [{ to: o.userId, refresh: true, text: card(T(`✅ Заказ №${no} выполнен`, `✅ Buyurtma №${no} bajarildi`), `<b>${esc(g.title)}</b>: ${what(c, g, o.items)}${loyalty ? `\n💎 ${T(`Кэшбэк: +${num(cashback)} баллов`, `Keshbek: +${num(cashback)} ball`)}` : ''}${promoLine}${levelUp}`, steps(lang, 'done', false, paid), T('Как всё прошло? Оцените 👇', 'Hammasi qanday o‘tdi? Baholang 👇')), buttons: [[1, 2, 3, 4, 5].map(n => btn(`${n}⭐`, `rate:${no}:${n}`)), [btn(T('🔁 Повторить заказ', '🔁 Buyurtmani takrorlash'), `again:${no}`), back(lang)]] }];
      if (o.gift) out.push({ to: o.userId, text: T(`🎁 Перешлите другу:\n\n«${esc(o.note)}»\nТебе подарили ${what(c, g, o.items)} (${esc(g.title)}) через ${esc(catalog.shopName)}!`, `🎁 Do‘stingizga yuboring:\n\n«${esc(o.note)}»\nSizga ${esc(catalog.shopName)} orqali ${what(c, g, o.items)} (${esc(g.title)}) sovg‘a qilishdi!`) });
      if (catalog.referralBonus > 0 && !u.bought && u.ref && db.users[u.ref]) {
        db.users[u.ref].points += catalog.referralBonus;
        out.push({ to: u.ref, refresh: true, text: tr(u.ref)(`👥 Ваш друг сделал первый заказ: <b>+${num(catalog.referralBonus)}</b> баллов.`, `👥 Do‘stingiz birinchi buyurtmasini berdi: <b>+${num(catalog.referralBonus)}</b> ball.`) });
      }
      u.bought = true;
      out.push({ to: id, text: `Заказ №${no} закрыт как выданный.` });
      return out;
    }

    function cancel(id, u, no) {
      const isTopup = !db.orders[no];
      const rec = (isTopup ? db.topups : db.orders)[no];
      // Отменить можно только своё и только до отправки чека
      if (!rec || rec.userId !== id || rec.status !== 'new') return u.step && u.step.name === 'receipt' ? [pending(id, u)] : [menu(id)];
      rec.status = 'cancelled';
      if (!isTopup) refund(rec);
      if (u.step && u.step.name === 'receipt' && u.step.no === no) u.step = null;
      const T = tr(id);
      return [{ to: id, refresh: true, text: isTopup ? T(`✖️ Пополнение №${no} отменено.`, `✖️ To‘ldirish №${no} bekor qilindi.`) : T(`✖️ Заказ №${no} отменён.`, `✖️ Buyurtma №${no} bekor qilindi.`) }, menu(id)];
    }

    const skipBtn = (id, no) => btn(tr(id)('Пропустить', 'O‘tkazib yuborish'), `skip:${no}`);
    function askReview(id, no) {
      const T = tr(id);
      return { to: id, text: card(T('✍️ Ваш отзыв', '✍️ Fikringiz'), T(`Напишите пару слов о заказе №${no} (до ${REVIEW_MAX} символов).\nОтзыв и ваше имя увидят другие покупатели.`, `№${no} buyurtma haqida ikki og‘iz yozing (${REVIEW_MAX} belgigacha).\nFikringiz va ismingizni boshqa xaridorlar ko‘radi.`)), buttons: [[skipBtn(id, no)]] };
    }
    const canReview = (id, o) => !!o && o.userId === id && o.status === 'done' && !!o.rating && !o.review;

    function saveReview(id, u, text, name) {
      const no = u.step.no, o = db.orders[no];
      if (!canReview(id, o)) { u.step = null; return [menu(id)]; }
      const clean = text.replace(/\s+/g, ' ').trim();
      const length = Array.from(clean).length;
      const T = tr(id);
      if (!length || length > REVIEW_MAX) return [{ to: id, text: length ? T(`⚠️ Слишком длинно: ${length} из ${REVIEW_MAX} символов. Сократите, пожалуйста.`, `⚠️ Juda uzun: ${REVIEW_MAX} belgidan ${length} ta. Iltimos, qisqartiring.`) : T('Напишите отзыв текстом.', 'Fikrni matn bilan yozing.'), buttons: [[skipBtn(id, no)]] }];
      db.reviewSeq = (db.reviewSeq || 0) + 1;
      o.review = { name: oneLine(name, 20) || 'Покупатель', text: clean, stars: o.rating, gameId: o.gameId, at: db.reviewSeq };
      u.step = null;
      return [
        { to: id, refresh: true, text: T('Спасибо за отзыв! 💬', 'Fikringiz uchun rahmat! 💬'), buttons: [[btn(T('⭐ Все отзывы', '⭐ Barcha fikrlar'), 'reviews'), back(langOf(id))]] },
        { to: adminId, text: card(`💬 Новый отзыв, заказ №${no}`, `${stars(o.rating)} <b>${esc(o.review.name)}</b>\n<i>${esc(clean)}</i>`, `Удалить текст: /delreview ${no}`) }
      ];
    }

    function deleteReview(id, no) {
      if (id !== adminId) return [{ to: id, text: 'Нет доступа.' }];
      const o = db.orders[no];
      if (!o || !o.review || !o.review.text) return [{ to: id, text: 'Отзыв не найден. Формат: /delreview номер_заказа' }];
      o.review.text = ''; // оценка остаётся, переписать отзыв нельзя
      return [{ to: id, refresh: true, text: `Текст отзыва к заказу №${esc(no)} удалён.` }];
    }

    const rating = () => {
      const rated = Object.values(db.orders).filter(o => o.rating);
      const avg = rated.length ? Math.round(rated.reduce((s, o) => s + o.rating, 0) / rated.length * 100) / 100 : 0;
      return [avg, rated.length];
    };
    const lastReviews = () => Object.values(db.orders).filter(o => o.review && o.review.text)
      .sort((a, b) => b.review.at - a.review.at).slice(0, 5).map(o => o.review);

    function reviewsView(id) {
      const [avg, count] = rating(), T = tr(id);
      const list = lastReviews().map(r => `${stars(r.stars)} <b>${esc(r.name)}</b> · ${esc((game(r.gameId) || { title: r.gameId }).title)}\n<i>${esc(r.text)}</i>`);
      return { to: id, text: card(T('⭐ Отзывы', '⭐ Fikrlar'), count ? T(`Средняя оценка: <b>${avg}</b> из 5 · оценок: ${count}`, `O‘rtacha baho: 5 dan <b>${avg}</b> · baholar: ${count}`) : '', list.join('\n\n') || T('Пока нет отзывов с текстом.', 'Hozircha matnli fikrlar yo‘q.')), buttons: [[back(langOf(id))]] };
    }

    function walletView(id, u) {
      const T = tr(id);
      const history = u.topups.slice(-5).reverse().map(no => db.topups[no]).map(t => `№${t.no} · ${cash(id, t.amount)} · ${T(...TOPUP_STATUS[t.status])}`).join('\n');
      return { to: id, text: card(T('👛 Кошелёк', '👛 Hamyon'), `${T('Баланс', 'Balans')}: <b>${cash(id, u.balance)}</b>`, history && `<b>${T('Пополнения', 'To‘ldirishlar')}</b>\n${history}`, T('Выберите сумму пополнения 👇', 'To‘ldirish summasini tanlang 👇')),
        buttons: [...grid(limits.presets.map(n => btn(`➕ ${cash(id, n)}`, `tu:${n}`))), [btn(T('✏️ Другая сумма', '✏️ Boshqa summa'), 'topup'), back(langOf(id))]] };
    }

    function onButton(id, u, data) {
      const [cmd, a, b] = String(data).split(':');
      const T = tr(id);
      // Любая другая кнопка выходит из режима вопроса и из режима ответа
      if (cmd !== 'help') u.ask = false;
      u.replyTo = null;
      if (cmd === 'help') return [startHelp(id, u)];
      if (cmd === 'hc') return [{ to: id, text: T('Отменено.', 'Bekor qilindi.') }, afterHelp(id, u)];
      if (cmd === 'rc') return id === adminId ? [{ to: id, text: 'Ответ отменён.' }] : [menu(id)];
      if (cmd === 'reply') {
        if (id !== adminId) return [{ to: id, text: T('Нет доступа.', 'Ruxsat yo‘q.') }];
        if (!db.users[a]) return [{ to: id, text: 'Клиент не найден.' }];
        u.replyTo = a;
        return [{ to: id, text: `✍️ Напишите ответ клиенту <code>${a}</code>. Следующее сообщение уйдёт ему.`, buttons: [[btn('✖️ Отмена', 'rc')]] }];
      }
      if (cmd === 'reqs') {
        const shown = reqCache.get(String(a));
        return [shown || (u.step && u.step.name === 'receipt' ? pending(id, u) : menu(id))];
      }
      if (cmd === 'openshop') return [menu(id)];
      if (cmd === 'lang') {
        u.lang = u.lang === 'uz' ? 'ru' : 'uz';
        const done = { to: id, refresh: true, text: u.lang === 'uz' ? '🇺🇿 Til o‘zbekchaga o‘zgartirildi.' : '🇷🇺 Язык переключён на русский.' };
        return [done, u.step && u.step.name === 'receipt' ? pending(id, u) : menu(id)];
      }
      if (cmd === 'sub') {
        u.notify = a === '1';
        const done = { to: id, text: u.notify ? T('🔔 Будем сообщать об акциях.', '🔔 Aksiyalar haqida xabar beramiz.') : T('🔕 Об акциях больше не пишем.', '🔕 Aksiyalar haqida endi yozmaymiz.') };
        return [done, u.step && u.step.name === 'receipt' ? pending(id, u) : menu(id)];
      }
      if (cmd === 'adm') return adminAction(id, a, b);
      if (cmd === 'order') return createOrder(id, u, a === '1', 'card');
      if (cmd === 'bal') {
        if (u.step && u.step.name === 'confirm' && String(u.step.draft) === b) return createOrder(id, u, a === '1', 'balance');
        if (u.step && u.step.name === 'confirm') return [{ to: id, text: T('Эта кнопка устарела. Проверьте заказ ещё раз.', 'Bu tugma eskirgan. Buyurtmani qayta tekshiring.') }, summary(id, u)];
        return u.step && u.step.name === 'receipt' ? [pending(id, u)] : [menu(id)];
      }
      if (cmd === 'cancel') return cancel(id, u, a);
      // Оценка: только свой выданный заказ и только один раз
      if (cmd === 'rate') {
        const o = db.orders[a], n = Number(b);
        if (!o || o.userId !== id || o.status !== 'done' || o.rating || ![1, 2, 3, 4, 5].includes(n)) return [{ to: id, text: T('Оценка уже принята или недоступна.', 'Baho allaqachon qabul qilingan yoki mavjud emas.') }];
        o.rating = n;
        const thanks = { to: id, refresh: true, text: `${T('Спасибо за оценку!', 'Bahoyingiz uchun rahmat!')} ${stars(n)}` };
        // Незаконченное оформление не перебиваем: отзыв тогда по кнопке
        if (!u.step) { u.step = { name: 'review', no: a }; return [thanks, askReview(id, a)]; }
        thanks.buttons = [[btn(T('✍️ Написать отзыв', '✍️ Fikr yozish'), `rv:${a}`)]];
        return [thanks];
      }
      // Пока ждём чек, другие разделы не стирают ожидание.
      if (u.step && u.step.name === 'receipt') return [pending(id, u)];
      if (cmd === 'skip') {
        if (u.step && u.step.name === 'review' && u.step.no === a) u.step = null;
        return [menu(id)];
      }
      if (u.step && ['review', 'amount', 'promo'].includes(u.step.name)) u.step = null;
      if (cmd === 'menu') { u.step = null; return [menu(id)]; }
      if (cmd === 'rv') {
        if (!canReview(id, db.orders[a])) return [{ to: id, text: T('Отзыв уже принят или недоступен.', 'Fikr allaqachon qabul qilingan yoki mavjud emas.') }];
        u.step = { name: 'review', no: a };
        return [askReview(id, a)];
      }
      if (cmd === 'promo') {
        if (u.promo || u.bought) return [attachPromo(id, u, '').msg];
        u.step = { name: 'promo' };
        return [{ to: id, text: card(T('🎟 Промокод', '🎟 Promokod'), T('Напишите промокод. Привязать можно один раз, до первого выполненного заказа.', 'Promokodni yozing. Uni bir marta, birinchi bajarilgan buyurtmagacha biriktirish mumkin.')), buttons: [[cancelBtn(id)]] }];
      }
      if (cmd === 'again') return repeatOrder(id, u, a);
      if (cmd === 'players') return [playersView(id, u)];
      if (cmd === 'del') {
        u.players = u.players.filter(([g, t]) => playerKey(g, t) !== a);
        return [Object.assign(playersView(id, u), { refresh: true })];
      }
      if (cmd === 'use' || cmd === 'sp') {
        const player = findPlayer(u, a);
        if (!player) return [playersView(id, u)];
        const [gameId, target] = player, g = game(gameId);
        if (cmd === 'use') return [{ to: id, text: packCard(id, g, `👤 <code>${esc(target)}</code>`), buttons: [...packButtons(id, g, `sp:${a}`), [back(langOf(id))]] }];
        const pack = /^\d+$/.test(b) && packsNow(g)[Number(b)];
        if (!pack) return [menu(id)];
        u.step = { name: 'confirm', gameId, items: [item(pack, 1)], target, gift: false, note: '' };
        return [summary(id, u)];
      }
      if (cmd === 'shop') return [gameList(id, 'g', T('🛒 Купить донат', '🛒 Donat olish'))];
      if (cmd === 'gift') return [gameList(id, 'gg', T('🎁 Что подарим другу?', '🎁 Do‘stingizga nima sovg‘a qilamiz?'))];
      if (cmd === 'budget') return [gameList(id, 'b', T('🧮 Подбор по бюджету', '🧮 Summaga qarab tanlash'))];
      if (cmd === 'reviews') return [reviewsView(id)];
      if (cmd === 'wallet') return [walletView(id, u)];
      if (cmd === 'topup') {
        u.step = { name: 'amount' };
        return [{ to: id, text: card(T('➕ Пополнение', '➕ To‘ldirish'), T(`Напишите сумму числом, от ${cash(id, limits.min)} до ${cash(id, limits.max)}.`, `Summani son bilan yozing: ${cash(id, limits.min)} dan ${cash(id, limits.max)} gacha.`)), buttons: [[cancelBtn(id)]] }];
      }
      if (cmd === 'tu') return createTopup(id, u, /^\d+$/.test(a) ? Number(a) : NaN);
      if (cmd === 'me' && loyalty) {
        const l = level(u), next = catalog.levels.find(x => x.from > u.spent);
        const filled = next ? Math.floor((u.spent - l.from) / (next.from - l.from) * 10) : 10;
        return [{ to: id, text: card(T('🏆 Мой уровень', '🏆 Darajam'),
          `${T('Уровень', 'Daraja')}: <b>${esc(lvlName(id, l))}</b> (${T('кэшбэк', 'keshbek')} ${Math.round(l.cashback * 100)}%)\n${'▰'.repeat(filled)}${'▱'.repeat(10 - filled)}\n${next ? T(`До уровня «${esc(next.name)}»: ${cash(id, next.from - u.spent)}`, `«${esc(lvlName(id, next))}» darajasigacha: ${cash(id, next.from - u.spent)}`) : T('Максимальный уровень', 'Eng yuqori daraja')}`,
          `💎 ${T('Баллы', 'Ballar')}: <b>${num(u.points)}</b>\n👛 ${T('Баланс', 'Balans')}: ${cash(id, u.balance)}\n🛒 ${T('Всего куплено', 'Jami xarid')}: ${cash(id, u.spent)}`), buttons: [[back(langOf(id))]] }];
      }
      if (cmd === 'ref' && catalog.referralBonus > 0) return [{ to: id, text: card(T('👥 Позвать друга', '👥 Do‘st chaqirish'), `${T('Ваша ссылка', 'Sizning havolangiz')}:\nhttps://t.me/${esc(opts.botName || 'YOUR_BOT')}?start=ref_${id}`, T(`Когда друг купит и получит первый товар, вам начислят <b>${num(catalog.referralBonus)}</b> баллов (1 балл = 1 сум).`, `Do‘stingiz birinchi mahsulotni sotib olib, qo‘lga kiritgach, sizga <b>${num(catalog.referralBonus)}</b> ball beriladi (1 ball = 1 so‘m).`)), buttons: [[back(langOf(id))]] }];
      const g = game(a);
      if (!g) return [menu(id)];
      if (cmd === 'g' || cmd === 'gg') {
        return [{ to: id, text: packCard(id, g), buttons: [...packButtons(id, g, `${cmd === 'gg' ? 'gp' : 'p'}:${g.id}`), [back(langOf(id))]] }];
      }
      if (cmd === 'p' || cmd === 'gp') {
        const pack = /^\d+$/.test(b) && packsNow(g)[Number(b)];
        return pack ? [askTarget(id, u, g.id, [item(pack, 1)], cmd === 'gp')] : [menu(id)];
      }
      if (cmd === 'b') {
        u.step = { name: 'budget', gameId: g.id };
        return [{ to: id, text: card(esc(g.title), T('Сколько сумов готовы потратить?\nНапример: 100000', 'Qancha so‘m sarflamoqchisiz?\nMasalan: 100000')), buttons: [[cancelBtn(id)]] }];
      }
      if (cmd === 'take') {
        const s = u.step;
        return s && s.name === 'combo' ? [askTarget(id, u, s.gameId, s.items, false)] : [menu(id)];
      }
      return [menu(id)];
    }

    function fromShop(id, u, arg) {
      if (arg === 'help') return [startHelp(id, u)];
      const top = /^t_(\d{1,9})$/.exec(arg);
      if (top) return onWebApp(id, u, JSON.stringify({ action: 'topup', amount: Number(top[1]) }));
      const m = /^w_([a-z0-9]+)((?:_\d{1,3}x\d{1,3}){1,8})-([cb])-([A-Za-z0-9_-]{0,48})$/.exec(arg);
      if (!m) return null;
      let target = '';
      try { target = decodeURIComponent(escape(atob(m[4].replace(/-/g, '+').replace(/_/g, '/')))); } catch (e) { return null; }
      const items = m[2].slice(1).split('_').map(r => r.split('x').map(Number));
      return onWebApp(id, u, JSON.stringify({ game: m[1], items, target, gift: false, note: '', pay: m[3] === 'c' ? 'card' : 'balance', direct: m[3] === 'c' }));
    }

    function onText(id, u, text, name) {
      const [command, arg] = text.split(/\s+/);
      if (command.startsWith('/')) { u.ask = false; u.replyTo = null; }
      if (command === '/start') {
        const promo = arg && arg.startsWith('promo_') ? [attachPromo(id, u, arg.slice(6)).msg] : [];
        if (arg && /^ref_\d+$/.test(arg) && arg.slice(4) !== id && !u.ref && !u.bought) u.ref = arg.slice(4);
        // Магазин, открытый кнопкой под сообщением, передаёт выбор ссылкой /start: заказ, пополнение, поддержка
        const shopped = fromShop(id, u, arg || '');
        if (shopped) return shopped;
        if (opts.startLang) u.lang = opts.startLang; // приветствие всегда начинается на этом языке, другой — кнопкой
        if (u.step && u.step.name === 'receipt') return [welcome(id, name), pending(id, u), ...promo];
        u.step = null;
        // Заказ, выбранный на сайте: /start o_<игра>_<пакет>x<кол-во>_...
        const web = /^o_([a-z0-9]+)((?:_\d{1,3}x\d{1,3}){1,8})$/.exec(arg || '');
        if (web) {
          const g = game(web[1]), rows = web[2].slice(1).split('_').map(r => r.split('x').map(Number));
          if (g && rows.every(([i, n]) => g.packs[i] && n >= 1 && n <= 100) && new Set(rows.map(r => r[0])).size === rows.length) {
            return [welcome(id, name), ...[askTarget(id, u, g.id, rows.map(([i, n]) => item(packsNow(g)[i], n)), false)].flat()];
          }
        }
        return [welcome(id, name), ...promo];
      }
      if (command === '/menu') return [fullMenu(id)];
      if (command === '/lang' || command === '/uz' || command === '/ru') {
        const want = command.slice(1);
        if (want === 'lang' || want !== u.lang) return onButton(id, u, 'lang');
        return [u.step && u.step.name === 'receipt' ? pending(id, u) : menu(id)];
      }
      if (command === '/promo') return promoCommand(id, text.split(/\s+/).slice(1));
      if (command === '/delreview') return deleteReview(id, arg);
      if (command === '/deal') return setDeal(id, text.split(/\s+/).slice(1));
      if (u.replyTo && id === adminId) return sendAnswer(id, u, text);
      if (u.ask) return sendQuestion(id, u, text, name);
      const s = u.step, T = tr(id);
      if (!s) return [menu(id)];
      if (s.name === 'receipt') return [{ to: id, text: T('📎 Жду скриншот чека (картинкой).', '📎 Chek skrinshotini kutyapman (rasm ko‘rinishida).'), buttons: pending(id, u).buttons }];
      if (s.name === 'review') {
        if (text.startsWith('/')) { u.step = null; return [menu(id)]; }
        return saveReview(id, u, text, name);
      }
      if (s.name === 'promo') {
        if (text.startsWith('/')) { u.step = null; return [menu(id)]; }
        const { ok, msg } = attachPromo(id, u, text);
        if (ok || u.promo || u.bought) u.step = null;
        else msg.buttons = [[cancelBtn(id)]];
        return [Object.assign(msg, { refresh: ok })];
      }
      if (s.name === 'amount') {
        const digits = text.replace(/\s/g, '');
        return createTopup(id, u, /^\d+$/.test(digits) ? Number(digits) : NaN);
      }
      if (s.name === 'budget') {
        const budget = Number(text.replace(/\s/g, ''));
        if (!Number.isFinite(budget) || budget <= 0) return [{ to: id, text: T('Напишите сумму числом, например 100000.', 'Summani son bilan yozing, masalan 100000.') }];
        const g = game(s.gameId);
        const packs = packsNow(g);
        const combo = bestCombo(packs, budget);
        const min = cash(id, Math.min(...packs.map(p => p[1])));
        if (!combo.units) return [{ to: id, text: T(`Минимальный пакет — ${min}. Напишите другую сумму.`, `Eng kichik paket — ${min}. Boshqa summa yozing.`), buttons: [[cancelBtn(id)]] }];
        const items = Object.entries(combo.counts).map(([i, n]) => item(packs[i], n));
        u.step = { name: 'combo', gameId: g.id, items };
        return [{ to: id, text: card(T(`🧮 Лучший набор на ${cash(id, budget)}`, `🧮 ${cash(id, budget)} uchun eng yaxshi to‘plam`), itemsText(id, g, items), T(`Итого: <b>${combo.units} ${esc(g.unit)}</b> за <b>${cash(id, combo.cost)}</b>`, `Jami: <b>${combo.units} ${esc(unit(id, g))}</b> — <b>${cash(id, combo.cost)}</b>`)), buttons: [[btn(T('✅ Беру набор', '✅ Shuni olaman'), `take:${g.id}`), cancelBtn(id)]] }];
      }
      if (s.name === 'target') {
        const g = game(s.gameId);
        if (!validTarget(g.idType, text)) return [{ to: id, text: `${T('⚠️ Не похоже на правильные данные.\nНужно', '⚠️ Ma’lumot noto‘g‘ri ko‘rinadi.\nKerak')}: ${esc(idLabel(id, g))}` }];
        s.target = text;
        if (s.gift) { s.name = 'note'; return [{ to: id, text: T('💌 Напишите короткое поздравление для открытки:', '💌 Tabriknoma uchun qisqa tabrik yozing:') }]; }
        s.name = 'confirm';
        return [summary(id, u)];
      }
      if (s.name === 'note') {
        s.note = text.slice(0, 200);
        s.name = 'confirm';
        return [summary(id, u)];
      }
      return [menu(id)];
    }

    // Заказ или пополнение из мини-приложения. Данным клиента не доверяем: цены и баланс только отсюда.
    function onWebApp(id, u, raw) {
      const waiting = () => u.step && u.step.name === 'receipt';
      const bad = () => [waiting() ? pending(id, u) : { to: id, text: tr(id)('Не получилось прочитать заказ. Откройте магазин ещё раз.', 'Buyurtmani o‘qib bo‘lmadi. Do‘konni qayta oching.') }];
      let d;
      try { d = JSON.parse(raw); } catch (e) { return bad(); }
      if (!d || typeof d !== 'object') return bad();
      if (d.lang === 'ru' || d.lang === 'uz') u.lang = d.lang; // язык, выбранный в мини-приложении
      // Промокод и вопрос в поддержку не трогают ожидание чека
      if (d.action === 'support') return [startHelp(id, u)];
      if (d.action === 'promo') {
        const { ok, msg } = attachPromo(id, u, d.code);
        if (ok && u.step && u.step.name === 'promo') u.step = null;
        return [Object.assign(msg, { refresh: ok })];
      }
      if (waiting()) return [pending(id, u)];
      if (d.action !== undefined) {
        if (d.action === 'topup' && validAmount(d.amount)) { skipGate = true; try { return createTopup(id, u, d.amount); } finally { skipGate = false; } }
        return bad();
      }
      const g = game(d.game);
      if (!g || !Array.isArray(d.items) || !d.items.length || d.items.length > g.packs.length) return bad();
      if (d.pay !== undefined && d.pay !== 'card' && d.pay !== 'balance') return bad();
      const seen = new Set();
      for (const row of d.items) {
        if (!Array.isArray(row)) return bad();
        const [i, n] = row;
        if (!Number.isInteger(i) || !g.packs[i] || seen.has(i) || !Number.isInteger(n) || n < 1 || n > 100) return bad();
        seen.add(i);
      }
      const target = String(d.target || '').trim();
      if (!validTarget(g.idType, target)) return bad();
      const gift = d.gift === true;
      u.step = { name: 'confirm', gameId: g.id, items: d.items.map(([i, n]) => item(packsNow(g)[i], n)), target, gift, note: gift ? String(d.note || '').slice(0, 200) : '', pay: d.pay };
      if (d.direct === true && d.pay === 'card') {
        // Оплата картой из приложения: предупреждение и реквизиты уже показаны там, баллы списаны в той же сумме
        skipGate = true;
        try {
          const out = createOrder(id, u, true, 'card'), o = db.orders[db.seq];
          if (o && o.userId === id && d.expect !== undefined && d.expect !== o.pay) {
            const T = tr(id);
            out.push({ to: id, text: T(`⚠️ Цена изменилась: по заказу №${o.no} нужно ${cash(id, o.pay)}. Если вы перевели другую сумму, напишите в поддержку.`, `⚠️ Narx o‘zgardi: №${o.no} buyurtma bo‘yicha ${cash(id, o.pay)} kerak. Boshqa summa o‘tkazgan bo‘lsangiz, yordam xizmatiga yozing.`) });
            out.push({ to: adminId, text: `⚠️ Заказ №${o.no}: клиенту в приложении показали ${money(d.expect || 0)}, а цена ${money(o.pay)}. Проверьте сумму перевода.` });
          }
          return out;
        } finally { skipGate = false; }
      }
      return [summary(id, u)];
    }

    function route(id, u, event) {
      if (event.type === 'webapp' || event.type === 'photo') u.ask = false;
      if (event.type === 'webapp') u.replyTo = null;
      if (event.type === 'button') return onButton(id, u, event.data);
      if (event.type === 'webapp') return onWebApp(id, u, event.data);
      if (event.type === 'photo') return gotReceipt(id, u, event.fileId);
      return onText(id, u, String(event.text || '').trim(), event.name);
    }

    function handle(userId, event) {
      const id = String(userId);
      return route(id, user(id), event).map(m => Object.assign(m, { html: true }));
    }

    // Данные для мини-приложения: только своё, общий рейтинг и отзывы
    function snapshot(userId) {
      const id = String(userId), u = user(id);
      const orders = u.history.slice(-8).reverse().map(no => {
        const o = db.orders[no];
        const g = game(o.gameId);
        const items = g ? o.items.map(([units, , n, label]) => [packIndex(g, units, label), n]).filter(([i]) => i >= 0) : [];
        return [o.no, o.gameId, totalUnits(o.items), o.pay, o.status, o.gift ? '' : o.target, items, o.at ? Math.floor(o.at / 1000) : 0];
      });
      const topups = u.topups.slice(-5).reverse().map(no => {
        const t = db.topups[no];
        return [t.no, t.amount, t.status];
      });
      const reviews = lastReviews().map(r => [r.name, r.stars, r.text, r.gameId]);
      const d = activeDeal();
      const players = u.players.filter(([g]) => game(g));
      // Популярное: игры по числу выполненных заказов, только когда набралась статистика
      const sold = {}, doneAll = Object.values(db.orders).filter(o => o.status === 'done');
      doneAll.forEach(o => { sold[o.gameId] = (sold[o.gameId] || 0) + 1; });
      const pop = doneAll.length >= 5 ? Object.entries(sold).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([g]) => g).filter(game) : [];
      return { lang: u.lang, points: u.points, spent: u.spent, balance: u.balance, orders, topups, rating: rating(), reviews, pop, card: catalog.payCard, ref: opts.botName ? `https://t.me/${opts.botName}?start=ref_${id}` : '', players, deal: d ? [d.gameId, d.packIndex, d.price, d.until] : null, promo: u.promo || '' };
    }

    return { handle, snapshot, lang: id => langOf(String(id)), db };
  }

  const api = { createShop, bestCombo, money, validTarget };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Shop = api;
})(this);
