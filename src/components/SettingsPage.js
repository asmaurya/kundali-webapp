import React, { useState } from 'react';
import { Box, Button, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import TuneIcon from '@mui/icons-material/Tune';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import DeleteOutlinedIcon from '@mui/icons-material/DeleteOutlined';
import { useNavigate } from 'react-router-dom';
import { useLocale } from '../i18n/LocaleContext';
import AppModal from './AppModal';

function SettingsPage({ onBack, onClearAllData }) {
  const navigate = useNavigate();
  const { locale, setLocale, t, locales, syncStatus } = useLocale();
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);

  const statusLabel =
    syncStatus === 'synced'
      ? t('savedSynced')
      : syncStatus === 'syncing'
        ? t('syncing')
        : syncStatus === 'error'
          ? t('syncFailed')
          : t('savedLocal');

  const confirmDelete = async () => {
    if (clearing || !onClearAllData) return;
    setClearing(true);
    try {
      await onClearAllData();
    } finally {
      setClearing(false);
      setConfirmClear(false);
    }
  };

  return (
    <Box className="stack-page">
      <Box className="hill-deco" sx={{ opacity: 0.7 }} />
      <Box sx={{ position: 'relative', zIndex: 1, width: 'min(720px, 100%)', margin: '0 auto', padding: '28px 32px 48px' }}>
        <Button startIcon={<ArrowBackIcon />} onClick={onBack} sx={{ color: '#1E1B2E', pl: 0, mb: 2 }}>
          {t('backHome')}
        </Button>

        <Typography component="h2" sx={{ fontSize: 26, fontWeight: 700, color: '#1E1B2E' }}>
          {t('settingsTitle')}
        </Typography>
        <Typography sx={{ mt: 0.5, fontSize: 15, color: '#3A3550' }}>{t('settingsSubtitle')}</Typography>

        <Box className="panel" sx={{ mt: 3 }}>
          <Typography sx={{ fontWeight: 700, color: '#1E1B2E' }}>{t('language')}</Typography>
          <Typography sx={{ mt: 0.5, fontSize: 14, color: '#4A4560' }}>{t('languageHelp')}</Typography>

          <ToggleButtonGroup
            exclusive
            value={locale}
            onChange={(_event, value) => value && setLocale(value)}
            sx={{ mt: 2, display: 'flex', flexWrap: 'wrap', gap: 1 }}
          >
            {locales.map((item) => (
              <ToggleButton
                key={item.code}
                value={item.code}
                sx={{
                  px: 2.5,
                  py: 1,
                  textTransform: 'none',
                  borderColor: '#D8CFE6',
                  color: '#3A3550',
                  '&.Mui-selected': {
                    bgcolor: '#EFE9F7',
                    color: '#5B3FA0',
                    borderColor: '#5B3FA0',
                  },
                }}
              >
                {item.nativeLabel}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>

          <Typography sx={{ mt: 2, fontSize: 13, color: '#6A6580' }}>{statusLabel}</Typography>
        </Box>

        <Box className="panel" sx={{ mt: 2.5 }}>
          <Typography sx={{ fontWeight: 700, color: '#1E1B2E' }}>Memory</Typography>
          <Typography sx={{ mt: 0.5, fontSize: 14, color: '#4A4560' }}>
            Review remembered details used in chart readings, edit or delete them, and see what you
            shared with live astrologers.
          </Typography>
          <Button
            startIcon={<AutoAwesomeIcon fontSize="small" />}
            onClick={() => navigate('/memory')}
            sx={{ mt: 2, textTransform: 'none', color: '#B7791F' }}
          >
            Open Memory
          </Button>
        </Box>

        <Box className="panel" sx={{ mt: 2.5 }}>
          <Typography sx={{ fontWeight: 700, color: '#1E1B2E' }}>LLM Lab</Typography>
          <Typography sx={{ mt: 0.5, fontSize: 14, color: '#4A4560' }}>
            Edit the master chat prompt, choose provider and model, capture thinking separately, and
            tweak generation parameters.
          </Typography>
          <Button
            startIcon={<TuneIcon />}
            onClick={() => navigate('/settings/llm')}
            sx={{ mt: 2, textTransform: 'none', color: '#5B3FA0' }}
          >
            Open LLM Lab
          </Button>
        </Box>

        <Box className="panel" sx={{ mt: 2.5 }}>
          <Typography sx={{ fontWeight: 700, color: '#1E1B2E' }}>{t('clearAllTitle')}</Typography>
          <Typography sx={{ mt: 0.5, fontSize: 14, color: '#4A4560' }}>{t('clearAllHelp')}</Typography>
          <Button
            startIcon={<DeleteOutlinedIcon />}
            onClick={() => setConfirmClear(true)}
            sx={{ mt: 2, textTransform: 'none', color: '#9B2C2C' }}
          >
            {t('clearAllData')}
          </Button>
        </Box>
      </Box>

      <AppModal
        open={confirmClear}
        onClose={() => !clearing && setConfirmClear(false)}
        title={t('clearAllConfirmTitle')}
        actions={
          <>
            <Button onClick={() => setConfirmClear(false)} disabled={clearing} sx={{ textTransform: 'none' }}>
              {t('cancel')}
            </Button>
            <Button
              onClick={confirmDelete}
              disabled={clearing}
              sx={{ textTransform: 'none', color: '#9B2C2C', fontWeight: 700 }}
            >
              {t('clearAllData')}
            </Button>
          </>
        }
      >
        <Typography sx={{ fontSize: 15, color: '#3A3550' }}>{t('clearAllConfirmBody')}</Typography>
      </AppModal>
    </Box>
  );
}

export default SettingsPage;
