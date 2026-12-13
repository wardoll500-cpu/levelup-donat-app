// Логика магазина без привязки к Telegram: одна и та же для бота и для demo.html.
// handle(userId, event) -> список сообщений { to, text, buttons }.
(function (root) {
  const money = n => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' сум';
  const btn = (text, data) => ({ text, data });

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
    const db = opts.db || {};
    db.users = db.users || {};
    db.orders = db.orders || {};
    db.seq = db.seq || 1000;

    const user = id => db.users[id] || (db.users[id] = { points: 0, spent: 0, step: null, ref: null, bought: false, history: [] });
    const game = id => catalog.games.find(g => g.id === id);
    const level = u => [...catalog.levels].reverse().find(l => u.spent >= l.from);

    const menu = id => ({ to: id, text: `🎮 ${catalog.shopName}\nЧто делаем?`, buttons: [
      [btn('🛒 Купить донат', 'shop')],
      [btn('🧮 Подобрать по бюджету', 'budget')],
      [btn('🎁 Подарить другу', 'gift')],
      [btn('🏆 Мой уровень и баллы', 'me'), btn('👥 Позвать друга', 'ref')]
    ] });

    const gameList = (id, prefix, text) => ({ to: id, text, buttons: [
      ...catalog.games.map(g => [btn(g.title, `${prefix}:${g.id}`)]), [btn('⬅️ Меню', 'menu')]
    ] });

    const itemsText = (g, items) => items.map(([units, price, n]) => `${n} × ${units} ${g.unit} — ${money(price * n)}`).join('\n');
    const totalUnits = items => items.reduce((s, [units, , n]) => s + units * n, 0);

    function askTarget(id, u, gameId, items, gift) {
      const g = game(gameId);
      u.step = { name: 'target', gameId, items, gift };
      return { to: id, text: `${g.title}\n${itemsText(g, items)}\n\n${gift ? 'Данные ДРУГА. ' : ''}Отправьте: ${g.idLabel}`, buttons: [[btn('✖️ Отмена', 'menu')]] };
    }

    function summary(id, u) {
      const s = u.step, g = game(s.gameId);
      const sum = s.items.reduce((a, [, price, n]) => a + price * n, 0);
      const usable = Math.min(u.points, Math.floor(sum * catalog.maxPointsShare));
      const rows = [[btn(`✅ Оформить за ${money(sum)}`, 'order:0')]];
      if (usable > 0) rows.push([btn(`💎 Списать ${usable} баллов → ${money(sum - usable)}`, 'order:1')]);
      rows.push([btn('✖️ Отмена', 'menu')]);
      return { to: id, text: `Проверьте заказ:\n${g.title}\n${itemsText(g, s.items)}\nПолучатель: ${s.target}${s.gift ? `\n🎁 Открытка: «${s.note}»` : ''}`, buttons: rows };
    }

    function createOrder(id, u, usePoints) {
      const s = u.step;
      if (!s || s.name !== 'confirm') return [menu(id)];
      const sum = s.items.reduce((a, [, price, n]) => a + price * n, 0);
      const points = usePoints ? Math.min(u.points, Math.floor(sum * catalog.maxPointsShare)) : 0;
      u.points -= points; // резервируем; при отмене вернём
      const no = String(++db.seq);
      db.orders[no] = { no, userId: id, gameId: s.gameId, items: s.items, target: s.target, gift: s.gift, note: s.note || '', sum, points, pay: sum - points, status: 'new' };
      u.history.push(no);
      u.step = { name: 'receipt', no };
      return [{ to: id, text: `🧾 Заказ №${no}\nК оплате: ${money(sum - points)}\nКарта: ${catalog.payCard}\n\nПосле перевода пришлите скриншот чека.`, buttons: [[btn('✖️ Отменить заказ', `cancel:${no}`)]] }];
    }

    function refund(order) {
      db.users[order.userId].points += order.points;
    }

    function gotReceipt(id, u, fileId) {
      const s = u.step;
      if (!s || s.name !== 'receipt') return [{ to: id, text: 'Чек сейчас не нужен. Сначала оформите заказ.', buttons: [[btn('⬅️ Меню', 'menu')]] }];
      const o = db.orders[s.no];
      o.status = 'check';
      u.step = null;
      const g = game(o.gameId);
      return [
        { to: id, text: `⏳ Чек получен. Проверяем оплату по заказу №${o.no}.`, buttons: [[btn('⬅️ Меню', 'menu')]] },
        { to: adminId, fileId, text: `🔔 АДМИН: заказ №${o.no}\n${g.title}: ${totalUnits(o.items)} ${g.unit}\nПолучатель: ${o.target}\nДолжно прийти: ${money(o.pay)}\n\n⚠️ Проверьте поступление в банке, скриншот легко подделать.`,
          buttons: [[btn('✅ Оплата есть, выдал', `adm:ok:${o.no}`), btn('❌ Отклонить', `adm:no:${o.no}`)]] }
      ];
    }

    function adminAction(id, action, no) {
      if (id !== adminId) return [{ to: id, text: 'Нет доступа.' }];
      const o = db.orders[no];
      if (!o || o.status !== 'check') return [{ to: id, text: `Заказ №${no} уже обработан или не найден.` }];
      const u = user(o.userId), g = game(o.gameId);
      if (action === 'no') {
        o.status = 'rejected';
        refund(o);
        return [
          { to: o.userId, refresh: true, text: `❌ Оплата по заказу №${no} не найдена. Баллы возвращены. Напишите в поддержку.`, buttons: [[btn('⬅️ Меню', 'menu')]] },
          { to: id, text: `Заказ №${no} отклонён.` }
        ];
      }
      o.status = 'done';
      const back = Math.floor(o.pay * level(u).cashback);
      const before = level(u).name;
      u.points += back;
      u.spent += o.pay;
      const out = [{ to: o.userId, refresh: true, text: `✅ Заказ №${no} выполнен: ${totalUnits(o.items)} ${g.unit}.\n+${back} баллов.${level(u).name !== before ? `\n🏆 Новый уровень: ${level(u).name}!` : ''}`, buttons: [[1, 2, 3, 4, 5].map(n => btn(`${n}⭐`, `rate:${no}:${n}`)), [btn('⬅️ Меню', 'menu')]] }];
      if (o.gift) out.push({ to: o.userId, text: `🎁 Перешлите другу:\n\n«${o.note}»\nТебе подарили ${totalUnits(o.items)} ${g.unit} (${g.title}) через ${catalog.shopName}!` });
      if (!u.bought && u.ref && db.users[u.ref]) {
        db.users[u.ref].points += catalog.referralBonus;
        out.push({ to: u.ref, text: `👥 Ваш друг сделал первый заказ: +${catalog.referralBonus} баллов.` });
      }
      u.bought = true;
      out.push({ to: id, text: `Заказ №${no} закрыт как выданный.` });
      return out;
    }

    function onButton(id, u, data) {
      const [cmd, a, b] = String(data).split(':');
      if (cmd === 'adm') return adminAction(id, a, b);
      if (cmd === 'order') return createOrder(id, u, a === '1');
      if (cmd === 'cancel') {
        const o = db.orders[a];
        if (!o || o.userId !== id || o.status !== 'new') return [menu(id)];
        o.status = 'cancelled';
        refund(o);
        u.step = null;
        return [{ to: id, refresh: true, text: `Заказ №${a} отменён.` }, menu(id)];
      }
      // Отзыв: только свой выданный заказ и только один раз
      if (cmd === 'rate') {
        const o = db.orders[a], stars = Number(b);
        if (!o || o.userId !== id || o.status !== 'done' || o.rating || ![1, 2, 3, 4, 5].includes(stars)) return [{ to: id, text: 'Оценка уже принята или недоступна.' }];
        o.rating = stars;
        return [{ to: id, refresh: true, text: 'Спасибо за оценку! ⭐' }];
      }
      // Пока ждём чек, другие разделы не стирают ожидание.
      if (u.step && u.step.name === 'receipt') {
        const no = u.step.no;
        return [{ to: id, text: `У вас неоплаченный заказ №${no}. Пришлите чек или отмените заказ.`, buttons: [[btn('✖️ Отменить заказ', `cancel:${no}`)]] }];
      }
      if (cmd === 'menu') { u.step = null; return [menu(id)]; }
      if (cmd === 'shop') return [gameList(id, 'g', 'Выберите игру:')];
      if (cmd === 'gift') return [gameList(id, 'gg', '🎁 Что подарим другу?')];
      if (cmd === 'budget') return [gameList(id, 'b', '🧮 Для какой игры подобрать?')];
      if (cmd === 'me') {
        const l = level(u), next = catalog.levels.find(x => x.from > u.spent);
        return [{ to: id, text: `🏆 Уровень: ${l.name} (кэшбэк ${l.cashback * 100}%)\n💎 Баллы: ${u.points}\n🛒 Всего куплено: ${money(u.spent)}${next ? `\nДо уровня «${next.name}»: ${money(next.from - u.spent)}` : ''}`, buttons: [[btn('⬅️ Меню', 'menu')]] }];
      }
      if (cmd === 'ref') return [{ to: id, text: `👥 Ваша ссылка:\nhttps://t.me/${opts.botName || 'YOUR_BOT'}?start=ref_${id}\n\nЗа первый заказ друга вы получите ${catalog.referralBonus} баллов.`, buttons: [[btn('⬅️ Меню', 'menu')]] }];
      const g = game(a);
      if (!g) return [menu(id)];
      if (cmd === 'g' || cmd === 'gg') {
        return [{ to: id, text: `${g.title}: выберите пакет`, buttons: [
          ...g.packs.map(([units, price], i) => [btn(`${units} ${g.unit} — ${money(price)}`, `${cmd === 'gg' ? 'gp' : 'p'}:${g.id}:${i}`)]),
          [btn('⬅️ Меню', 'menu')]
        ] }];
      }
      if (cmd === 'p' || cmd === 'gp') {
        const pack = g.packs[b];
        return pack ? [askTarget(id, u, g.id, [[pack[0], pack[1], 1]], cmd === 'gp')] : [menu(id)];
      }
      if (cmd === 'b') {
        u.step = { name: 'budget', gameId: g.id };
        return [{ to: id, text: `Сколько сумов готовы потратить? Например: 100000`, buttons: [[btn('✖️ Отмена', 'menu')]] }];
      }
      if (cmd === 'take') {
        const s = u.step;
        return s && s.name === 'combo' ? [askTarget(id, u, s.gameId, s.items, false)] : [menu(id)];
      }
      return [menu(id)];
    }

    function onText(id, u, text) {
      const s = u.step;
      if (text.startsWith('/start')) {
        const ref = text.split(' ')[1];
        if (ref && ref.startsWith('ref_') && ref.slice(4) !== id && !u.ref && !u.bought) u.ref = ref.slice(4);
        if (s && s.name === 'receipt') return onButton(id, u, 'menu');
        u.step = null;
        return [menu(id)];
      }
      if (!s) return [menu(id)];
      if (s.name === 'budget') {
        const budget = Number(text.replace(/\s/g, ''));
        if (!Number.isFinite(budget) || budget <= 0) return [{ to: id, text: 'Напишите сумму числом, например 100000.' }];
        const g = game(s.gameId);
        const combo = bestCombo(g.packs, budget);
        if (!combo.units) return [{ to: id, text: `Минимальный пакет — ${money(Math.min(...g.packs.map(p => p[1])))}. Напишите другую сумму.`, buttons: [[btn('✖️ Отмена', 'menu')]] }];
        const items = Object.entries(combo.counts).map(([i, n]) => [g.packs[i][0], g.packs[i][1], n]);
        u.step = { name: 'combo', gameId: g.id, items };
        return [{ to: id, text: `Лучший набор на ${money(budget)}:\n${itemsText(g, items)}\n\nИтого: ${combo.units} ${g.unit} за ${money(combo.cost)}`, buttons: [[btn('✅ Беру этот набор', `take:${g.id}`)], [btn('✖️ Отмена', 'menu')]] }];
      }
      if (s.name === 'target') {
        const g = game(s.gameId);
        if (!validTarget(g.idType, text)) return [{ to: id, text: `Не похоже на правильные данные. Нужно: ${g.idLabel}` }];
        s.target = text;
        if (s.gift) { s.name = 'note'; return [{ to: id, text: 'Напишите короткое поздравление для открытки:' }]; }
        s.name = 'confirm';
        return [summary(id, u)];
      }
      if (s.name === 'note') {
        s.note = text.slice(0, 200);
        s.name = 'confirm';
        return [summary(id, u)];
      }
      if (s.name === 'receipt') return [{ to: id, text: 'Жду скриншот чека (картинкой).', buttons: [[btn('✖️ Отменить заказ', `cancel:${s.no}`)]] }];
      return [menu(id)];
    }

    // Заказ из мини-приложения. Данным клиента не доверяем: цены берём только из каталога.
    function onWebApp(id, u, raw) {
      if (u.step && u.step.name === 'receipt') return onButton(id, u, 'menu');
      const bad = [{ to: id, text: 'Не получилось прочитать заказ. Откройте магазин ещё раз.' }];
      let d;
      try { d = JSON.parse(raw); } catch (e) { return bad; }
      const g = d && game(d.game);
      if (!g || !Array.isArray(d.items) || !d.items.length || d.items.length > g.packs.length) return bad;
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
      u.step = { name: 'confirm', gameId: g.id, items: d.items.map(([i, n]) => [g.packs[i][0], g.packs[i][1], n]), target, gift, note: gift ? String(d.note || '').slice(0, 200) : '' };
      return [summary(id, u)];
    }

    function handle(userId, event) {
      const id = String(userId);
      const u = user(id);
      if (event.type === 'button') return onButton(id, u, event.data);
      if (event.type === 'webapp') return onWebApp(id, u, event.data);
      if (event.type === 'photo') return gotReceipt(id, u, event.fileId);
      return onText(id, u, String(event.text || '').trim());
    }

    // Данные для мини-приложения: только своё и общий рейтинг
    function snapshot(userId) {
      const id = String(userId), u = user(id);
      const rated = Object.values(db.orders).filter(o => o.rating);
      const avg = rated.length ? Math.round(rated.reduce((s, o) => s + o.rating, 0) / rated.length * 100) / 100 : 0;
      const orders = u.history.slice(-8).reverse().map(no => {
        const o = db.orders[no];
        return [o.no, o.gameId, o.items.reduce((s, [units, , n]) => s + units * n, 0), o.pay, o.status];
      });
      return { points: u.points, spent: u.spent, orders, rating: [avg, rated.length], ref: opts.botName ? `https://t.me/${opts.botName}?start=ref_${id}` : '' };
    }

    return { handle, snapshot, db };
  }

  const api = { createShop, bestCombo, money, validTarget };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Shop = api;
})(this);
