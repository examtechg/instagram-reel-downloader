document.addEventListener('DOMContentLoaded', function() {
    // Set current year in footer
    const currentYearSpan = document.getElementById('currentYear');
    if (currentYearSpan) {
        currentYearSpan.textContent = new Date().getFullYear();
    }

    const urlInput = document.getElementById('urlInput');
    const downloadBtn = document.getElementById('downloadBtn');
    const pasteBtn = document.getElementById('pasteBtn');
    const clearBtn = document.getElementById('clearBtn');
    const statusMessage = document.getElementById('statusMessage');
    const hamburgerMenu = document.getElementById('hamburgerMenu');
    const navMenu = document.getElementById('navMenu');
    const videoOutput = document.getElementById('videoOutput');
    const videoPlayer = document.getElementById('videoPlayer');
    const playbackSpeed = document.getElementById('playbackSpeed');
    const pipBtn = document.getElementById('pipBtn');
    const downloadVideoBtn = document.getElementById('downloadVideoBtn');

    function isValidInstagramUrl(url) {
        const instagramRegex = /(?:https?:\/\/)?(?:www\.)?instagram\.com\/(?:reel|p|tv)\/[\w-]+\/?/;
        return instagramRegex.test(url);
    }

    function showStatus(type, message) {
        statusMessage.className = 'status-message ' + type;
        statusMessage.textContent = message;
        statusMessage.style.display = 'block';
    }

    function hideStatus() {
        statusMessage.style.display = 'none';
    }

    function resetStatus() {
        hideStatus();
        urlInput.style.borderColor = '#e0e0e0';
    }

    function updateClearButton() {
        if (urlInput.value.trim().length > 0) {
            clearBtn.style.display = 'block';
        } else {
            clearBtn.style.display = 'none';
        }
    }

    async function handlePaste() {
        try {
            const text = await navigator.clipboard.readText();
            if (text) {
                urlInput.value = text;
                updateClearButton();
                resetStatus();
                urlInput.focus();
            }
        } catch (err) {
            showStatus('error', 'Unable to paste. Please check clipboard permissions.');
        }
    }

    function handleClear() {
        urlInput.value = '';
        clearBtn.style.display = 'none';
        resetStatus();
        urlInput.focus();
    }

    async function handleDownload() {
        const url = urlInput.value.trim();

        if (!url) {
            showStatus('error', 'Please enter an Instagram URL');
            urlInput.style.borderColor = '#dc3545';
            urlInput.focus();
            return;
        }

        if (!isValidInstagramUrl(url)) {
            showStatus('error', 'Please enter a valid Instagram URL (reel, post, or video)');
            urlInput.style.borderColor = '#dc3545';
            urlInput.focus();
            return;
        }

        downloadBtn.disabled = true;
        downloadBtn.textContent = 'Processing...';
        showStatus('loading', 'Fetching video information...');

        try {
            // Try server-side first
            let response = await fetch('/api/download', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ url })
            });

            let data = await response.json();

            // If server fails, try client-side fetching
            if (!response.ok || !data.success) {
                console.log('Server failed, trying client-side fetching...');
                showStatus('loading', 'Trying alternative method...');
                
                data = await tryClientSideFetch(url);
            }

            if (data && data.success) {
                showStatus('loading', 'Loading video...');

                // Try loading via proxy first
                const proxyUrl = `/api/proxy-video?url=${encodeURIComponent(data.downloadUrl)}`;
                
                // Show video output screen
                videoOutput.style.display = 'block';
                videoPlayer.src = proxyUrl;
                videoPlayer.load();
                
                // Store URLs for the download button
                downloadVideoBtn.dataset.url = proxyUrl;
                downloadVideoBtn.dataset.originalUrl = data.downloadUrl;
                
                // Try to play, if it fails, try blob approach
                videoPlayer.play().catch(async (e) => {
                    console.log('Proxy playback failed, trying blob approach:', e);
                    showStatus('loading', 'Trying alternative video loading...');
                    
                    try {
                        const blobResponse = await fetch(data.downloadUrl);
                        if (blobResponse.ok) {
                            const blob = await blobResponse.blob();
                            const blobUrl = URL.createObjectURL(blob);
                            videoPlayer.src = blobUrl;
                            videoPlayer.load();
                            downloadVideoBtn.dataset.url = blobUrl;
                            videoPlayer.play().catch(playErr => console.log('Blob playback also failed:', playErr));
                        }
                    } catch (blobErr) {
                        console.log('Blob approach failed:', blobErr);
                        showStatus('success', 'Video loaded (use download button to save)');
                    }
                });
                
                showStatus('success', 'Video loaded successfully!');
            } else {
                showStatus('error', data.message || 'Failed to download video. Please try again.');
            }
        } catch (error) {
            console.error('Download error:', error);
            showStatus('error', 'Network error. Please check your connection and try again.');
        } finally {
            downloadBtn.disabled = false;
            downloadBtn.textContent = 'Download Now';
        }
    }

    // Client-side fetch fallback (uses user's browser, bypasses server restrictions)
    async function tryClientSideFetch(url) {
        try {
            // Try to fetch Instagram page directly from browser
            const response = await fetch(url, {
                method: 'GET',
                credentials: 'omit',
                headers: {
                    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
                }
            });

            if (!response.ok) {
                throw new Error('Failed to fetch Instagram page');
            }

            const html = await response.text();
            
            // Extract video URL from HTML
            const videoUrl = extractVideoUrlFromHtml(html);
            
            if (videoUrl) {
                return {
                    success: true,
                    downloadUrl: videoUrl,
                    via: 'client-side'
                };
            } else {
                // Try embed page as fallback
                const embedUrl = url.replace(/\/?$/, '/embed/captioned/');
                const embedResponse = await fetch(embedUrl);
                const embedHtml = await embedResponse.text();
                const embedVideoUrl = extractVideoUrlFromHtml(embedHtml);
                
                if (embedVideoUrl) {
                    return {
                        success: true,
                        downloadUrl: embedVideoUrl,
                        via: 'client-side-embed'
                    };
                }
            }
            
            return {
                success: false,
                message: 'Could not extract video URL from page'
            };
        } catch (error) {
            console.error('Client-side fetch error:', error);
            return {
                success: false,
                message: 'Client-side fetch failed'
            };
        }
    }

    // Extract video URL from HTML (client-side version)
    function extractVideoUrlFromHtml(html) {
        const patterns = [
            /<meta property="og:video" content="([^"]+)"/,
            /<meta property="og:video:secure_url" content="([^"]+)"/,
            /"video_url":"([^"]+)"/,
            /"video_versions":\[{"url":"([^"]+)"/,
            /"play_url":"([^"]+)"/,
            /"browser_media_url":"([^"]+)"/,
            /https?:\/\/[^"'\s]*\.mp4[^"'\s]*/
        ];

        for (const pattern of patterns) {
            const match = html.match(pattern);
            if (match && match[1]) {
                return match[1].replace(/\\\//g, '/');
            }
        }
        return null;
    }

    downloadBtn.addEventListener('click', handleDownload);
    pasteBtn.addEventListener('click', handlePaste);
    clearBtn.addEventListener('click', handleClear);

    urlInput.addEventListener('input', function() {
        resetStatus();
        updateClearButton();
    });

    urlInput.addEventListener('keypress', function(e) {
        if (e.key === 'Enter') {
            handleDownload();
        }
    });

    const navLinks = document.querySelectorAll('nav a');
    navLinks.forEach(link => {
        link.addEventListener('click', function(e) {
            e.preventDefault();
            const targetId = this.getAttribute('href');
            const targetSection = document.querySelector(targetId);
            if (targetSection) {
                targetSection.scrollIntoView({ behavior: 'smooth' });
            }
        });
    });

    // Accordion functionality for troubleshooting and FAQ sections
    const accordionHeaders = document.querySelectorAll('.accordion-header');
    accordionHeaders.forEach(header => {
        header.addEventListener('click', function() {
            const item = this.parentElement;
            const content = this.nextElementSibling;
            const isActive = item.classList.contains('active');

            // Close all other accordions within the same section
            const parentSection = item.closest('.troubleshoot-list, .faq-grid');
            if (parentSection) {
                parentSection.querySelectorAll('.accordion-item').forEach(otherItem => {
                    if (otherItem !== item) {
                        otherItem.classList.remove('active');
                        otherItem.querySelector('.accordion-content').style.maxHeight = '0';
                    }
                });
            }

            // Toggle current accordion
            if (isActive) {
                item.classList.remove('active');
                content.style.maxHeight = '0';
            } else {
                item.classList.add('active');
                content.style.maxHeight = content.scrollHeight + 'px';
            }
        });
    });

    // Hamburger menu toggle functionality
    hamburgerMenu.addEventListener('click', function() {
        const isActive = this.classList.toggle('active');
        navMenu.classList.toggle('active');
        this.setAttribute('aria-expanded', isActive);
    });

    // Close menu when clicking on a nav link
    navMenu.querySelectorAll('a').forEach(link => {
        link.addEventListener('click', function() {
            hamburgerMenu.classList.remove('active');
            navMenu.classList.remove('active');
            hamburgerMenu.setAttribute('aria-expanded', 'false');
        });
    });

    // Playback speed control
    playbackSpeed.addEventListener('change', function() {
        videoPlayer.playbackRate = parseFloat(this.value);
    });

    // Picture in Picture
    pipBtn.addEventListener('click', async function() {
        try {
            if (document.pictureInPictureElement) {
                await document.exitPictureInPicture();
            } else {
                await videoPlayer.requestPictureInPicture();
            }
        } catch (error) {
            console.error('PiP error:', error);
            showStatus('error', 'Picture-in-Picture is not supported or an error occurred');
        }
    });

    // Download video button
    downloadVideoBtn.addEventListener('click', function() {
        const originalUrl = this.dataset.originalUrl;
        
        if (!originalUrl) {
            showStatus('error', 'No video URL available');
            return;
        }

        showStatus('loading', 'Downloading video...');

        // Use server-side download endpoint for proper file streaming
        const downloadUrl = `/api/download-file?url=${encodeURIComponent(originalUrl)}`;
        
        // Create download link
        const downloadLink = document.createElement('a');
        downloadLink.href = downloadUrl;
        downloadLink.download = 'instagram-reel.mp4';
        downloadLink.style.display = 'none';
        document.body.appendChild(downloadLink);
        downloadLink.click();
        document.body.removeChild(downloadLink);
        
        showStatus('success', 'Download started!');
    });
});
