(function () {
  "use strict";
  Office.onReady();
  // Keep the 2.0 menu working until Word reloads the catalog manifest.
  const modes = {copyMarkdown:"markdown", smartToggle:"auto", toTrackedChanges:"reverse", toUspto:"uspto",
    toUsptoMixed:"mixed", toUsptoStrike:"strike", checkStatuses:"statuses", claimStatus:"claimStatus"};
  for (const [command,mode] of Object.entries(modes)) {
    Office.actions.associate(command, async event => {
      // The deadline covers the original prompt AND any subsequent error notice.
      const deadline = Date.now() + 180000;
      const word = window.KolslawWord;
      try {
        if (mode==="markdown") await word.copyMarkdown(deadline);
        else if (mode==="claimStatus") await word.claimStatus(deadline);
        else if (mode==="statuses") await word.notice(await word.statusReport(), deadline, "Check Statuses");
        else await word.convert(mode, deadline);
      } catch (e) {
        try { await word.notice(e.message || "Word could not complete the conversion.", deadline); }
        catch (_) { console.error("Could not display the conversion notice."); }
      } finally {
        event.completed();
      }
    });
  }
})();
