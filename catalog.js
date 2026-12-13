// Ассортимент и настройки. Цены в сумах: не выше розницы yupay.uz на 13.12.2026 (Brawl Stars — пример). Перед продажей сверьте себестоимость.
(function (root) {
  const CATALOG = {
    shopName: 'LevelUp Donat',
    games: [
      { id: 'pubg', title: '🔫 PUBG Mobile', unit: 'UC', idLabel: 'Player ID (только цифры)', idLabelUz: 'Player ID (faqat raqamlar)', idType: 'digits',
        packs: [[60, 12000], [325, 60000], [660, 120000], [1800, 300000], [3850, 590000]] },
      { id: 'ff', title: '🔥 Free Fire', unit: 'алмазов', unitUz: 'almaz', idLabelUz: 'Player ID (faqat raqamlar)', idLabel: 'Player ID (только цифры)', idType: 'digits', short: '💎',
        packs: [[110, 10500], [341, 33500], [572, 52000], [1166, 102500], [2398, 203500]] },
      { id: 'mlbb', title: '⚔️ Mobile Legends', unit: 'алмазов', unitUz: 'almaz', idLabelUz: 'ID va Zone ID, masalan 12345678 1234', idLabel: 'ID и Zone ID, например 12345678 1234', idType: 'idzone', short: '💎',
        packs: [[86, 16000], [172, 32500], [257, 48500], [706, 127000], [2195, 373000]] },
      { id: 'brawl', title: '💥 Brawl Stars', unit: 'гемов', unitUz: 'gem', idLabel: 'тег игрока, например #2PP0Y8', idLabelUz: 'o‘yinchi tegi, masalan #2PP0Y8', idType: 'tag', short: '💎',
        packs: [[30, 26000], [80, 62000], [170, 122000], [360, 245000], [950, 600000]] },
      { id: 'roblox', title: '🟥 Roblox', unit: 'Robux', idLabel: 'ник в Roblox', idLabelUz: 'Roblox nikingiz', idType: 'nick', short: 'R$',
        packs: [[100, 15500], [500, 66000], [800, 121500], [1000, 129000], [4500, 647000]] },
      { id: 'stars', title: '⭐ Telegram Stars', unit: 'Stars', idLabel: '@username получателя', idLabelUz: 'qabul qiluvchining @username manzili', idType: 'username', short: '⭐',
        packs: [[50, 12000], [100, 24500], [250, 61000], [500, 120000], [1000, 237000]] }
    ],
    // Уровни: сколько всего куплено -> какой кэшбэк баллами (1 балл = 1 сум скидки)
    levels: [
      { name: 'Новичок', nameUz: 'Yangi o‘yinchi', from: 0, cashback: 0.01 },
      { name: 'Воин', nameUz: 'Jangchi', from: 300000, cashback: 0.02 },
      { name: 'Легенда', nameUz: 'Afsona', from: 1500000, cashback: 0.03 }
    ],
    maxPointsShare: 0.2,   // баллами можно оплатить не больше 20% заказа
    referralBonus: 3000,   // пригласившему за первый выполненный заказ друга
    topup: { min: 5000, max: 5000000, presets: [20000, 50000, 100000, 200000] } // пополнение кошелька
  };
  if (typeof module !== 'undefined') module.exports = CATALOG;
  else root.CATALOG = CATALOG;
})(this);
