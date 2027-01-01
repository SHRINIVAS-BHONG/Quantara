# Privacy

An account statement holds a PAN, a home address and every investment someone has made. Quantara needs to
read it and has no reason to receive it. This page says what is protected, how, how to check it, and what is
not covered.

## What the server can learn

| You do this | The server sees |
|---|---|
| Open a statement, or make any plan from it | Nothing |
| Search for a fund, or add one to My cost | Nothing. The browser searches a list of every fund, the same for everyone |
| Type an amount | Nothing |
| Pick a fund on the home page, or open a fund's own page | A request for that fund |
| Load the site | A normal page load. Quantara writes no access log and sets no cookies |

## How it is enforced

1. **Everything is fetched first.** Fund prices, the PDF reader, fonts and evidence arrive before a file can be
   opened, so nothing later depends on the network.
2. **The tab cuts itself off.** Just before the file is read, the page adds a Content-Security-Policy that
   allows no requests at all. A page can tighten its policy but never loosen it, so no code that runs
   afterwards can undo this, including a bug or a compromised library of ours. Reloading ends it, and that
   also clears the statement from memory.
3. **The PDF reader is cut off from the start.** It runs in a worker, which does not follow the page's policy.
   Its own policy allows no network connection.
4. **Less is kept.** A PAN is used to tell family members apart while reading and is then replaced by a number.
   Nothing from a statement is written to disk.

## Check it yourself

- Press **Try to send something out** under any plan. It tries four ways of reaching our own server and shows what
  the browser did.
- Or turn off the network before choosing a file. The plan still appears.
- Or run `node scripts/check_privacy.mjs http://127.0.0.1:8000 <path to Chrome>`. It opens a statement in a real
  browser, tries to get data out, deletes the policy and tries again, and tries from inside the PDF reader. CI is
  set up to run it on pull requests.

## What this does not cover

- **You have to trust the first page load.** A server that was taken over could send different code. Running
  Quantara on your own computer removes that risk.
- **A policy covers requests, not everything.** It does not stop a page from navigating somewhere else, and
  browsers do not agree on applying it to WebRTC. Quantara's code does neither, but the browser does not
  enforce that part.
- **Your device.** Browser extensions, malware and anyone using your unlocked screen can see what you see.
- **Things you save.** My cost keeps the funds and amounts you type in this browser so they are there
  next time. Remove them on that page. A printed plan or a calendar file holds the details of your plan.
- **A proxy in front of the server** may keep logs of its own.
