(function () {
  const MAX_PAGE_LOG_LENGTH = 64 * 1024;

  window.onerror = (message, url, line, col, err) => {
    if (typeof localStorage === 'undefined') {
      if (err) {
        console.error(err);
      } else {
        console.error(`${url}:${line}:${col}: ${typeof message === 'string' ? message : 'Script error'}`);
      }
      return;
    }
    const storedLog: unknown = localStorage['log'];
    let log = typeof storedLog === 'string' ? storedLog : '';
    const stack = err instanceof Error ? err.stack : undefined;
    if (stack) {
      log += stack + '\n\n';
    } else {
      const messageText = typeof message === 'string' ? message : 'Script error';
      log += `${url}:${line}:${col}:\t${messageText}\n\n`;
    }
    localStorage['log'] = log.length > MAX_PAGE_LOG_LENGTH ? log.slice(-MAX_PAGE_LOG_LENGTH) : log;
  };
}).call(this);
