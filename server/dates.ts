const MSK_DATE = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', year: 'numeric' });

/** unix-секунды → дд.мм.гггг по Москве. */
export const formatDateMsk = (sec: number) => MSK_DATE.format(new Date(sec * 1000));
