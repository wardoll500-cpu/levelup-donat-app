// Логика магазина без привязки к Telegram: одна и та же для бота и для demo.html.
// handle(userId, event) -> список сообщений { to, text, buttons, html, fileId, refresh }.
// Тексты размечены для parse_mode HTML: всё, что ввёл пользователь, проходит через esc().
(function (root) {
  const num = n => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const money = n => num(n) + ' сум';
  const btn = (text, data) => ({ text, data });
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const LINE = '━━━━━━━━━━━━━━';
  const REVIEW_MAX = 70;
  // Сообщение из блоков: заголовок, затем блоки через разделитель (пустые пропускаются)
  const card = (title, ...blocks) => [`<b>${title}</b>`, ...blocks.filter(Boolean)].join(`\n${LINE}\n`);
  const grid = (list, size = 2) => list.reduce((rows, b, i) => (i % size ? rows[rows.length - 1].push(b) : rows.push([b]), rows), []);
  const back = () => btn('⬅️ Меню', 'menu');
  const oneLine = (s, max) => Array.from(String(s || '').replace(/\s+/g, ' ').trim()).slice(0, max).join('');
  const stars = n => '★'.repeat(n) + '☆'.repeat(5 - n);

  // Шаги заказа и пополнения: что пройдено, что сейчас, что впереди
  function steps(status, topup, fromBalance) {
    const names = ['Оформлен', fromBalance ? 'Оплачен с баланса' : 'Оплата переводом', 'Проверка', topup ? 'Зачисление' : 'Выдача'];
    if (status === 'rejected') return `✅ ${names[0]}\n❌ Отклонён`;
    if (status === 'cancelled') return `✅ ${names[0]}\n✖️ Отменён`;
    const at = status === 'new' ? 1 : status === 'check' ? 2 : 4;
    return names.map((n, i) => `${i < at ? '✅' : i === at ? '⏳' : '▫️'} ${n}`).join('\n');
  }
  const TOPUP_STATUS = { new: '🧾 ждёт чек', check: '⏳ проверяем', done: '✅ зачислено', rejected: '❌ отклонено', cancelled: '✖️ отменено' };

  // Лучший набор пакетов на бюджет: максимум валюты, при равенстве — дешевле.
  function bestCombo(packs, budget) {
    const STEP = 1000;
    const size = Math.floor(Math.min(budget, 10000000) / STEP);
    const best = [{ units: 0, cost: 0, pick: -1, prev: 0 }];
    for (let b = 1; b <= size; b++) {
      let cur = { units: best[b - 1].units, cost: best[b - 1].cost, pick: -1, prev: b - 1 };
      packs.forEach(([units, price], i) => {
        const need = Math.ceil(price / STEP);
        if (need > b) return;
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
    return /^@[A-Za-z0-9_]{5,32}$/.test(s);
  }

  function createShop(catalog, opts) {
    const adminId = String(opts.adminId);
    const limits = Object.assign({ min: 5000, max: 5000000, presets: [20000, 50000, 100000, 200000] }, catalog.topup);
    const db = opts.db || {};
    db.users = db.users || {};
    db.orders = db.orders || {};
    db.topups = db.topups || {};
    db.seq = db.seq || 1000; // номера заказов и пополнений общие

    // Старые записи в data.json дополняются новыми полями
    const user = id => {
      const u = db.users[id] || (db.users[id] = { points: 0, spent: 0, step: null, ref: null, bought: false, history: [] });
      u.balance = u.balance || 0;
      u.history = u.history || [];
      u.topups = u.topups || [];
      return u;
    };
    const game = id => catalog.games.find(g => g.id === id);
    const level = u => [...catalog.levels].reverse().find(l => u.spent >= l.from);
    const validAmount = n => Number.isInteger(n) && n >= limits.min && n <= limits.max;

    const menuButtons = () => [
      [btn('🛒 Купить донат', 'shop'), btn('🎁 Подарить', 'gift')],
      [btn('🧮 По бюджету', 'budget'), btn('👛 Кошелёк', 'wallet')],
      [btn('⭐ Отзывы', 'reviews'), btn('🏆 Мой уровень', 'me')],
      [btn('👥 Позвать друга', 'ref')]
    ];
    const menu = id => {
      const u = user(id);
      return { to: id, text: card(`🎮 ${esc(catalog.shopName)}`, `👛 Баланс: <b>${money(u.balance)}</b>\n💎 Баллы: <b>${num(u.points)}</b>`, 'Что делаем?'), buttons: menuButtons() };
    };
    const welcome = (id, name) => ({ to: id, text: card(`🎮 ${esc(catalog.shopName)}`,
      `👋 ${name ? `Привет, ${esc(oneLine(name, 32))}!` : 'Привет!'}\nПополняем игры и Telegram Stars. Пароль от игры не нужен.`,
      '1️⃣ Выберите игру и пакет\n2️⃣ Отправьте ID получателя\n3️⃣ Оплатите картой или с баланса\n4️⃣ Получите донат после проверки',
      `💎 Кэшбэк баллами до ${Math.round(Math.max(...catalog.levels.map(l => l.cashback)) * 100)}% · 👥 бонус за друга`) });

    const gameList = (id, prefix, title) => ({ to: id, text: card(title, 'Выберите игру 👇'), buttons: [
      ...grid(catalog.games.map(g => btn(g.title, `${prefix}:${g.id}`))), [back()]
    ] });

    const itemsText = (g, items) => items.map(([units, price, n]) => `▫️ ${n} × ${units} ${esc(g.unit)} — ${money(price * n)}`).join('\n');
    const totalUnits = items => items.reduce((s, [units, , n]) => s + units * n, 0);
    const totalSum = items => items.reduce((s, [, price, n]) => s + price * n, 0);
    const maxPoints = (u, sum) => Math.min(u.points, Math.floor(sum * catalog.maxPointsShare));

    // Пока ждём чек, это напоминание заменяет любые другие разделы
    function pending(id, u) {
      const { no, topup } = u.step;
      const rec = (topup ? db.topups : db.orders)[no];
      const what = topup ? `У вас неоплаченный счёт: пополнение №${no}` : `У вас неоплаченный заказ №${no}`;
      return { to: id, text: card('⏳ Ждём чек', `${what}\nСумма: <b>${money(rec.pay === undefined ? rec.amount : rec.pay)}</b>\nКарта: <code>${esc(catalog.payCard)}</code>`, 'Пришлите скриншот чека или отмените.'),
        buttons: [[btn(topup ? '✖️ Отменить пополнение' : '✖️ Отменить заказ', `cancel:${no}`)]] };
    }

    function askTarget(id, u, gameId, items, gift) {
      const g = game(gameId);
      u.step = { name: 'target', gameId, items, gift };
      return { to: id, text: card(esc(g.title), itemsText(g, items), `${gift ? '🎁 Данные <b>ДРУГА</b>.\n' : ''}✍️ Отправьте: ${esc(g.idLabel)}`), buttons: [[btn('✖️ Отмена', 'menu')]] };
    }

    // Подтверждение заказа. Ничего не списывается, пока пользователь не нажал кнопку.
    function summary(id, u) {
      const s = u.step, g = game(s.gameId);
      s.draft = db.draft = (db.draft || 0) + 1; // кнопка списания действует только для этого черновика
      const sum = totalSum(s.items), usable = maxPoints(u, sum);
      const payCard = btn('💳 Картой', 'order:0'), payBal = btn('👛 С баланса', `bal:0:${s.draft}`);
      const main = u.balance >= sum ? (s.pay === 'balance' ? [payBal, payCard] : [payCard, payBal]) : [payCard];
      const rows = [main];
      if (usable > 0) {
        const row = [btn('💎 Картой + баллы', 'order:1')];
        if (u.balance >= sum - usable) row.push(btn('💎 Баланс + баллы', `bal:1:${s.draft}`));
        rows.push(row);
      }
      const short = u.balance < sum - usable;
      rows.push(short ? [btn('➕ Пополнить', 'topup'), btn('✖️ Отмена', 'menu')] : [btn('✖️ Отмена', 'menu')]);
      return { to: id, text: card('🛒 Проверьте заказ',
        `<b>${esc(g.title)}</b>\n${itemsText(g, s.items)}`,
        `👤 Получатель: <code>${esc(s.target)}</code>${s.gift ? `\n🎁 Открытка: «${esc(s.note)}»` : ''}`,
        `💰 Итого: <b>${money(sum)}</b>${usable > 0 ? `\n💎 С баллами: <b>${money(sum - usable)}</b> (−${num(usable)})` : ''}\n👛 Баланс: ${money(u.balance)}${short && s.pay === 'balance' ? '\n⚠️ На балансе не хватает средств.' : ''}`), buttons: rows };
    }

    function adminOrder(o, fileId) {
      const g = game(o.gameId), paid = o.method === 'balance';
      return { to: adminId, fileId, text: card(`🔔 АДМИН: заказ №${o.no}`,
        `<b>${esc(g.title)}</b>: ${totalUnits(o.items)} ${esc(g.unit)}\n👤 Получатель: <code>${esc(o.target)}</code>`,
        paid ? `👛 Оплачен с баланса: <b>${money(o.pay)}</b>` : `💰 Должно прийти: <b>${money(o.pay)}</b>\n⚠️ Проверьте поступление в банке, скриншот легко подделать.`),
        buttons: [[btn(paid ? '✅ Выдал' : '✅ Оплата есть, выдал', `adm:ok:${o.no}`), btn('❌ Отклонить', `adm:no:${o.no}`)]] };
    }

    function createOrder(id, u, usePoints, method) {
      const s = u.step;
      if (!s || s.name !== 'confirm') return [menu(id)];
      const g = game(s.gameId);
      const sum = totalSum(s.items);
      const points = usePoints ? maxPoints(u, sum) : 0;
      const pay = sum - points;
      if (method === 'balance' && !(u.balance >= pay)) {
        return [{ to: id, text: card('👛 Не хватает средств', `Нужно: <b>${money(pay)}</b>\nНа балансе: ${money(u.balance)}`), buttons: [[btn('➕ Пополнить', 'topup'), back()]] }];
      }
      u.points -= points; // резервируем; при отмене вернём
      if (method === 'balance') u.balance -= pay;
      const no = String(++db.seq);
      const o = db.orders[no] = { no, userId: id, gameId: s.gameId, items: s.items, target: s.target, gift: s.gift, note: s.note || '', sum, points, pay, method, status: method === 'balance' ? 'check' : 'new' };
      u.history.push(no);
      const head = `<b>${esc(g.title)}</b>\n${itemsText(g, o.items)}`;
      if (method === 'balance') {
        u.step = null;
        return [
          { to: id, refresh: true, text: card(`🧾 Заказ №${no}`, head, `👛 Списано: <b>${money(pay)}</b>\nОстаток: ${money(u.balance)}`, steps('check', false, true)), buttons: [[back()]] },
          adminOrder(o)
        ];
      }
      u.step = { name: 'receipt', no };
      return [{ to: id, refresh: true, text: card(`🧾 Заказ №${no}`, head, `💰 К оплате: <b>${money(pay)}</b>\n💳 Карта: <code>${esc(catalog.payCard)}</code>`, steps('new'), '📎 После перевода пришлите скриншот чека.'), buttons: [[btn('✖️ Отменить заказ', `cancel:${no}`)]] }];
    }

    function createTopup(id, u, amount) {
      if (!validAmount(amount)) return [{ to: id, text: `⚠️ Сумма пополнения — целое число от ${money(limits.min)} до ${money(limits.max)}.`, buttons: [[btn('✖️ Отмена', 'menu')]] }];
      const no = String(++db.seq);
      db.topups[no] = { no, userId: id, amount, status: 'new' };
      u.topups.push(no);
      u.step = { name: 'receipt', no, topup: true };
      return [{ to: id, refresh: true, text: card(`➕ Пополнение №${no}`, `💰 Переведите: <b>${money(amount)}</b>\n💳 Карта: <code>${esc(catalog.payCard)}</code>`, steps('new', true), '📎 После перевода пришлите скриншот чека.'), buttons: [[btn('✖️ Отменить пополнение', `cancel:${no}`)]] }];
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
      if (!rec || rec.status !== 'new') return [{ to: id, text: 'Чек сейчас не нужен. Сначала оформите заказ или пополнение.', buttons: [[back()]] }];
      rec.status = 'check';
      u.step = null;
      if (s.topup) {
        return [
          { to: id, refresh: true, text: card('⏳ Чек получен', `Пополнение №${rec.no} на <b>${money(rec.amount)}</b>`, steps('check', true)), buttons: [[back()]] },
          { to: adminId, fileId, text: card(`🔔 АДМИН: пополнение №${rec.no}`, `💰 Должно прийти: <b>${money(rec.amount)}</b>\n⚠️ Проверьте поступление в банке, скриншот легко подделать.`),
            buttons: [[btn('✅ Деньги пришли', `adm:tok:${rec.no}`), btn('❌ Отклонить', `adm:tno:${rec.no}`)]] }
        ];
      }
      return [
        { to: id, refresh: true, text: card('⏳ Чек получен', `Проверяем оплату по заказу №${rec.no}.`, steps('check')), buttons: [[back()]] },
        adminOrder(rec, fileId)
      ];
    }

    function adminTopup(id, action, no) {
      const t = db.topups[no];
      if (!t || t.status !== 'check') return [{ to: id, text: `Пополнение №${esc(no)} уже обработано или не найдено.` }];
      const u = user(t.userId);
      if (action === 'tno') {
        t.status = 'rejected';
        return [
          { to: t.userId, refresh: true, text: card(`❌ Пополнение №${no}`, 'Перевод не найден, баланс не изменён. Напишите в поддержку.', steps('rejected', true)), buttons: [[back()]] },
          { to: id, text: `Пополнение №${no} отклонено.` }
        ];
      }
      t.status = 'done';
      u.balance += t.amount; // пополнение — не покупка: ни кэшбэка, ни уровня
      return [
        { to: t.userId, refresh: true, text: card(`✅ Пополнение №${no}`, `Зачислено: <b>${money(t.amount)}</b>\n👛 Баланс: <b>${money(u.balance)}</b>`, steps('done', true)), buttons: [[btn('🛒 Купить донат', 'shop'), back()]] },
        { to: id, text: `Пополнение №${no} зачислено.` }
      ];
    }

    function adminAction(id, action, no) {
      if (id !== adminId) return [{ to: id, text: 'Нет доступа.' }];
      if (action === 'tok' || action === 'tno') return adminTopup(id, action, no);
      if (action !== 'ok' && action !== 'no') return [{ to: id, text: 'Неизвестное действие.' }];
      const o = db.orders[no];
      if (!o || o.status !== 'check') return [{ to: id, text: `Заказ №${esc(no)} уже обработан или не найден.` }];
      const u = user(o.userId), g = game(o.gameId), paid = o.method === 'balance';
      if (action === 'no') {
        o.status = 'rejected';
        refund(o);
        const returned = [paid ? `👛 ${money(o.pay)} вернулись на баланс.` : '', o.points ? `💎 Баллы возвращены: ${num(o.points)}.` : ''].filter(Boolean).join('\n');
        return [
          { to: o.userId, refresh: true, text: card(`❌ Заказ №${no}`, `${paid ? 'Заказ отклонён.' : 'Оплата не найдена.'} Напишите в поддержку.`, returned, steps('rejected')), buttons: [[back()]] },
          { to: id, text: `Заказ №${no} отклонён.` }
        ];
      }
      o.status = 'done';
      const cashback = Math.floor(o.pay * level(u).cashback);
      const before = level(u).name;
      u.points += cashback;
      u.spent += o.pay;
      const out = [{ to: o.userId, refresh: true, text: card(`✅ Заказ №${no} выполнен`, `<b>${esc(g.title)}</b>: ${totalUnits(o.items)} ${esc(g.unit)}\n💎 Кэшбэк: +${num(cashback)} баллов${level(u).name !== before ? `\n🏆 Новый уровень: <b>${esc(level(u).name)}</b>!` : ''}`, steps('done', false, paid), 'Как всё прошло? Оцените 👇'), buttons: [[1, 2, 3, 4, 5].map(n => btn(`${n}⭐`, `rate:${no}:${n}`)), [back()]] }];
      if (o.gift) out.push({ to: o.userId, text: `🎁 Перешлите другу:\n\n«${esc(o.note)}»\nТебе подарили ${totalUnits(o.items)} ${esc(g.unit)} (${esc(g.title)}) через ${esc(catalog.shopName)}!` });
      if (!u.bought && u.ref && db.users[u.ref]) {
        db.users[u.ref].points += catalog.referralBonus;
        out.push({ to: u.ref, refresh: true, text: `👥 Ваш друг сделал первый заказ: <b>+${num(catalog.referralBonus)}</b> баллов.` });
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
      return [{ to: id, refresh: true, text: isTopup ? `✖️ Пополнение №${no} отменено.` : `✖️ Заказ №${no} отменён.` }, menu(id)];
    }

    function askReview(id, no) {
      return { to: id, text: card('✍️ Ваш отзыв', `Напишите пару слов о заказе №${no} (до ${REVIEW_MAX} символов).\nОтзыв и ваше имя увидят другие покупатели.`), buttons: [[btn('Пропустить', `skip:${no}`)]] };
    }
    const canReview = (id, o) => !!o && o.userId === id && o.status === 'done' && !!o.rating && !o.review;

    function saveReview(id, u, text, name) {
      const no = u.step.no, o = db.orders[no];
      if (!canReview(id, o)) { u.step = null; return [menu(id)]; }
      const clean = text.replace(/\s+/g, ' ').trim();
      const length = Array.from(clean).length;
      if (!length || length > REVIEW_MAX) return [{ to: id, text: length ? `⚠️ Слишком длинно: ${length} из ${REVIEW_MAX} символов. Сократите, пожалуйста.` : 'Напишите отзыв текстом.', buttons: [[btn('Пропустить', `skip:${no}`)]] }];
      db.reviewSeq = (db.reviewSeq || 0) + 1;
      o.review = { name: oneLine(name, 20) || 'Покупатель', text: clean, stars: o.rating, gameId: o.gameId, at: db.reviewSeq };
      u.step = null;
      return [
        { to: id, refresh: true, text: 'Спасибо за отзыв! 💬', buttons: [[btn('⭐ Все отзывы', 'reviews'), back()]] },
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
      const [avg, count] = rating();
      const list = lastReviews().map(r => `${stars(r.stars)} <b>${esc(r.name)}</b> · ${esc((game(r.gameId) || { title: r.gameId }).title)}\n<i>${esc(r.text)}</i>`);
      return { to: id, text: card('⭐ Отзывы', count ? `Средняя оценка: <b>${avg}</b> из 5 · оценок: ${count}` : '', list.join('\n\n') || 'Пока нет отзывов с текстом.'), buttons: [[back()]] };
    }

    function walletView(id, u) {
      const history = u.topups.slice(-5).reverse().map(no => db.topups[no]).map(t => `№${t.no} · ${money(t.amount)} · ${TOPUP_STATUS[t.status]}`).join('\n');
      return { to: id, text: card('👛 Кошелёк', `Баланс: <b>${money(u.balance)}</b>`, history && `<b>Пополнения</b>\n${history}`, 'Выберите сумму пополнения 👇'),
        buttons: [...grid(limits.presets.map(n => btn(`➕ ${money(n)}`, `tu:${n}`))), [btn('✏️ Другая сумма', 'topup'), back()]] };
    }

    function onButton(id, u, data) {
      const [cmd, a, b] = String(data).split(':');
      if (cmd === 'adm') return adminAction(id, a, b);
      if (cmd === 'order') return createOrder(id, u, a === '1', 'card');
      if (cmd === 'bal') {
        if (u.step && u.step.name === 'confirm' && String(u.step.draft) === b) return createOrder(id, u, a === '1', 'balance');
        if (u.step && u.step.name === 'confirm') return [{ to: id, text: 'Эта кнопка устарела. Проверьте заказ ещё раз.' }, summary(id, u)];
        return u.step && u.step.name === 'receipt' ? [pending(id, u)] : [menu(id)];
      }
      if (cmd === 'cancel') return cancel(id, u, a);
      // Оценка: только свой выданный заказ и только один раз
      if (cmd === 'rate') {
        const o = db.orders[a], n = Number(b);
        if (!o || o.userId !== id || o.status !== 'done' || o.rating || ![1, 2, 3, 4, 5].includes(n)) return [{ to: id, text: 'Оценка уже принята или недоступна.' }];
        o.rating = n;
        const thanks = { to: id, refresh: true, text: `Спасибо за оценку! ${stars(n)}` };
        // Незаконченное оформление не перебиваем: отзыв тогда по кнопке
        if (!u.step) { u.step = { name: 'review', no: a }; return [thanks, askReview(id, a)]; }
        thanks.buttons = [[btn('✍️ Написать отзыв', `rv:${a}`)]];
        return [thanks];
      }
      // Пока ждём чек, другие разделы не стирают ожидание.
      if (u.step && u.step.name === 'receipt') return [pending(id, u)];
      if (cmd === 'skip') {
        if (u.step && u.step.name === 'review' && u.step.no === a) u.step = null;
        return [menu(id)];
      }
      if (u.step && (u.step.name === 'review' || u.step.name === 'amount')) u.step = null;
      if (cmd === 'menu') { u.step = null; return [menu(id)]; }
      if (cmd === 'rv') {
        if (!canReview(id, db.orders[a])) return [{ to: id, text: 'Отзыв уже принят или недоступен.' }];
        u.step = { name: 'review', no: a };
        return [askReview(id, a)];
      }
      if (cmd === 'shop') return [gameList(id, 'g', '🛒 Купить донат')];
      if (cmd === 'gift') return [gameList(id, 'gg', '🎁 Что подарим другу?')];
      if (cmd === 'budget') return [gameList(id, 'b', '🧮 Подбор по бюджету')];
      if (cmd === 'reviews') return [reviewsView(id)];
      if (cmd === 'wallet') return [walletView(id, u)];
      if (cmd === 'topup') {
        u.step = { name: 'amount' };
        return [{ to: id, text: card('➕ Пополнение', `Напишите сумму числом, от ${money(limits.min)} до ${money(limits.max)}.`), buttons: [[btn('✖️ Отмена', 'menu')]] }];
      }
      if (cmd === 'tu') return createTopup(id, u, /^\d+$/.test(a) ? Number(a) : NaN);
      if (cmd === 'me') {
        const l = level(u), next = catalog.levels.find(x => x.from > u.spent);
        const filled = next ? Math.floor((u.spent - l.from) / (next.from - l.from) * 10) : 10;
        return [{ to: id, text: card('🏆 Мой уровень',
          `Уровень: <b>${esc(l.name)}</b> (кэшбэк ${Math.round(l.cashback * 100)}%)\n${'▰'.repeat(filled)}${'▱'.repeat(10 - filled)}\n${next ? `До уровня «${esc(next.name)}»: ${money(next.from - u.spent)}` : 'Максимальный уровень'}`,
          `💎 Баллы: <b>${num(u.points)}</b>\n👛 Баланс: ${money(u.balance)}\n🛒 Всего куплено: ${money(u.spent)}`), buttons: [[back()]] }];
      }
      if (cmd === 'ref') return [{ to: id, text: card('👥 Позвать друга', `Ваша ссылка:\nhttps://t.me/${esc(opts.botName || 'YOUR_BOT')}?start=ref_${id}`, `За первый заказ друга вы получите <b>${num(catalog.referralBonus)}</b> баллов.`), buttons: [[back()]] }];
      const g = game(a);
      if (!g) return [menu(id)];
      if (cmd === 'g' || cmd === 'gg') {
        return [{ to: id, text: card(esc(g.title), `Выберите пакет (${esc(g.unit)}).\nЦены в сумах.`), buttons: [
          ...grid(g.packs.map(([units, price], i) => btn(`${units} ${g.short || g.unit} · ${num(price)}`, `${cmd === 'gg' ? 'gp' : 'p'}:${g.id}:${i}`))),
          [back()]
        ] }];
      }
      if (cmd === 'p' || cmd === 'gp') {
        const pack = /^\d+$/.test(b) && g.packs[Number(b)];
        return pack ? [askTarget(id, u, g.id, [[pack[0], pack[1], 1]], cmd === 'gp')] : [menu(id)];
      }
      if (cmd === 'b') {
        u.step = { name: 'budget', gameId: g.id };
        return [{ to: id, text: card(esc(g.title), 'Сколько сумов готовы потратить?\nНапример: 100000'), buttons: [[btn('✖️ Отмена', 'menu')]] }];
      }
      if (cmd === 'take') {
        const s = u.step;
        return s && s.name === 'combo' ? [askTarget(id, u, s.gameId, s.items, false)] : [menu(id)];
      }
      return [menu(id)];
    }

    function onText(id, u, text, name) {
      const [command, arg] = text.split(/\s+/);
      if (command === '/start') {
        if (arg && /^ref_\d+$/.test(arg) && arg.slice(4) !== id && !u.ref && !u.bought) u.ref = arg.slice(4);
        if (u.step && u.step.name === 'receipt') return [welcome(id, name), pending(id, u)];
        u.step = null;
        return [Object.assign(welcome(id, name), { buttons: menuButtons() })];
      }
      if (command === '/delreview') return deleteReview(id, arg);
      const s = u.step;
      if (!s) return [menu(id)];
      if (s.name === 'receipt') return [{ to: id, text: '📎 Жду скриншот чека (картинкой).', buttons: pending(id, u).buttons }];
      if (s.name === 'review') {
        if (text.startsWith('/')) { u.step = null; return [menu(id)]; }
        return saveReview(id, u, text, name);
      }
      if (s.name === 'amount') {
        const digits = text.replace(/\s/g, '');
        return createTopup(id, u, /^\d+$/.test(digits) ? Number(digits) : NaN);
      }
      if (s.name === 'budget') {
        const budget = Number(text.replace(/\s/g, ''));
        if (!Number.isFinite(budget) || budget <= 0) return [{ to: id, text: 'Напишите сумму числом, например 100000.' }];
        const g = game(s.gameId);
        const combo = bestCombo(g.packs, budget);
        if (!combo.units) return [{ to: id, text: `Минимальный пакет — ${money(Math.min(...g.packs.map(p => p[1])))}. Напишите другую сумму.`, buttons: [[btn('✖️ Отмена', 'menu')]] }];
        const items = Object.entries(combo.counts).map(([i, n]) => [g.packs[i][0], g.packs[i][1], n]);
        u.step = { name: 'combo', gameId: g.id, items };
        return [{ to: id, text: card(`🧮 Лучший набор на ${money(budget)}`, itemsText(g, items), `Итого: <b>${combo.units} ${esc(g.unit)}</b> за <b>${money(combo.cost)}</b>`), buttons: [[btn('✅ Беру набор', `take:${g.id}`), btn('✖️ Отмена', 'menu')]] }];
      }
      if (s.name === 'target') {
        const g = game(s.gameId);
        if (!validTarget(g.idType, text)) return [{ to: id, text: `⚠️ Не похоже на правильные данные.\nНужно: ${esc(g.idLabel)}` }];
        s.target = text;
        if (s.gift) { s.name = 'note'; return [{ to: id, text: '💌 Напишите короткое поздравление для открытки:' }]; }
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
      if (u.step && u.step.name === 'receipt') return [pending(id, u)];
      const bad = [{ to: id, text: 'Не получилось прочитать заказ. Откройте магазин ещё раз.' }];
      let d;
      try { d = JSON.parse(raw); } catch (e) { return bad; }
      if (!d || typeof d !== 'object') return bad;
      if (d.action !== undefined) return d.action === 'topup' && validAmount(d.amount) ? createTopup(id, u, d.amount) : bad;
      const g = game(d.game);
      if (!g || !Array.isArray(d.items) || !d.items.length || d.items.length > g.packs.length) return bad;
      if (d.pay !== undefined && d.pay !== 'card' && d.pay !== 'balance') return bad;
      const seen = new Set();
      for (const row of d.items) {
        if (!Array.isArray(row)) return bad;
        const [i, n] = row;
        if (!Number.isInteger(i) || !g.packs[i] || seen.has(i) || !Number.isInteger(n) || n < 1 || n > 100) return bad;
        seen.add(i);
      }
      const target = String(d.target || '').trim();
      if (!validTarget(g.idType, target)) return bad;
      const gift = d.gift === true;
      u.step = { name: 'confirm', gameId: g.id, items: d.items.map(([i, n]) => [g.packs[i][0], g.packs[i][1], n]), target, gift, note: gift ? String(d.note || '').slice(0, 200) : '', pay: d.pay };
      return [summary(id, u)];
    }

    function route(id, u, event) {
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
        return [o.no, o.gameId, totalUnits(o.items), o.pay, o.status];
      });
      const topups = u.topups.slice(-5).reverse().map(no => {
        const t = db.topups[no];
        return [t.no, t.amount, t.status];
      });
      const reviews = lastReviews().map(r => [r.name, r.stars, r.text, r.gameId]);
      return { points: u.points, spent: u.spent, balance: u.balance, orders, topups, rating: rating(), reviews, ref: opts.botName ? `https://t.me/${opts.botName}?start=ref_${id}` : '' };
    }

    return { handle, snapshot, db };
  }

  const api = { createShop, bestCombo, money, validTarget };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Shop = api;
})(this);
