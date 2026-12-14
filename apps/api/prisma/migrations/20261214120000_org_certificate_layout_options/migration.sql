-- Organization certificate layout options:
--   logoAlignment / signatureAlignment / footerAlignment: left | center | right,
--     each set separately from the text alignment (the signature block moves
--     the signature, signatory name and designation together; the footer is
--     the "Issued by" block);
--   textColor: colour of the smaller details; the accent colour stays on the
--     heading, learner's name, course title and frame.
ALTER TABLE "OrgCertificateBranding"
  ADD COLUMN "logoAlignment" TEXT NOT NULL DEFAULT 'center',
  ADD COLUMN "signatureAlignment" TEXT NOT NULL DEFAULT 'left',
  ADD COLUMN "footerAlignment" TEXT NOT NULL DEFAULT 'left',
  ADD COLUMN "textColor" TEXT NOT NULL DEFAULT '#303030';
