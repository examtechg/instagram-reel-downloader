const express = require('express');
const axios = require('axios');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname)));

// Helper function to extract video URL from Instagram page HTML
function extractVideoUrl(html) {
    console.log('Attempting to extract video URL from HTML...');
    
    // Try og:video tag first
    const ogVideoMatch = html.match(/<meta property="og:video" content="([^"]+)"/);
    if (ogVideoMatch && ogVideoMatch[1]) {
        console.log('Found video URL via og:video');
        return ogVideoMatch[1];
    }

    // Try og:video:secure_url
    const ogSecureMatch = html.match(/<meta property="og:video:secure_url" content="([^"]+)"/);
    if (ogSecureMatch && ogSecureMatch[1]) {
        console.log('Found video URL via og:video:secure_url');
        return ogSecureMatch[1];
    }

    // Try to find video URL in JSON data (multiple patterns)
    const patterns = [
        /"video_url":"([^"]+)"/,
        /"video_versions":\[{"url":"([^"]+)"/,
        /"play_url":"([^"]+)"/,
        /"browser_media_url":"([^"]+)"/,
        /"url":"([^"]+\.mp4[^"]*)"/,
        /https?:\/\/[^"'\s]*\.mp4[^"'\s]*/
    ];

    for (const pattern of patterns) {
        const match = html.match(pattern);
        if (match && match[1]) {
            const url = match[1].replace(/\\\//g, '/');
            console.log('Found video URL via pattern:', pattern);
            return url;
        }
    }

    // Try to extract from script tags with JSON data
    const scriptMatch = html.match(/<script[^>]*>window\._sharedData\s*=\s*({.+?});<\/script>/);
    if (scriptMatch) {
        try {
            const jsonData = JSON.parse(scriptMatch[1]);
            // Navigate through the JSON structure to find video URL
            const entryData = jsonData.entry_data;
            if (entryData) {
                const pageType = Object.keys(entryData)[0];
                const mediaData = entryData[pageType]?.[0]?.graphql?.shortcode_media;
                if (mediaData) {
                    const videoUrl = mediaData.video_url || mediaData.video_versions?.[0]?.url;
                    if (videoUrl) {
                        console.log('Found video URL via _sharedData');
                        return videoUrl;
                    }
                }
            }
        } catch (e) {
            console.log('Failed to parse _sharedData:', e.message);
        }
    }

    console.log('No video URL found in HTML');
    return null;
}

// Helper function to extract thumbnail URL
function extractThumbnail(html) {
    const ogImageMatch = html.match(/<meta property="og:image" content="([^"]+)"/);
    if (ogImageMatch && ogImageMatch[1]) {
        return ogImageMatch[1];
    }
    return null;
}

app.post('/api/download', async (req, res) => {
    const { url } = req.body;

    if (!url) {
        return res.status(400).json({ 
            success: false, 
            message: 'URL is required' 
        });
    }

    try {
        // Validate Instagram URL
        const instagramRegex = /(?:https?:\/\/)?(?:www\.)?instagram\.com\/(?:reel|p|tv)\/[\w-]+\/?/;
        if (!instagramRegex.test(url)) {
            return res.status(400).json({ 
                success: false, 
                message: 'Please enter a valid Instagram URL (reel, post, or video)' 
            });
        }

        // Browser-like headers
        const headers = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9',
            'Accept-Encoding': 'gzip, deflate, br',
            'Cache-Control': 'no-cache',
            'Pragma': 'no-cache',
            'Sec-Fetch-Dest': 'document',
            'Sec-Fetch-Mode': 'navigate',
            'Sec-Fetch-Site': 'none',
            'Sec-Fetch-User': '?1',
            'Upgrade-Insecure-Requests': '1'
        };

        // Fetch the Instagram page HTML
        console.log('Fetching Instagram page:', url);
        const response = await axios({
            method: 'GET',
            url: url,
            headers: headers,
            timeout: 20000,
            maxRedirects: 5,
            validateStatus: function (status) {
                return status >= 200 && status < 500;
            }
        });

        const html = response.data;
        console.log('Fetched HTML length:', html.length);

        // Extract video URL
        const videoUrl = extractVideoUrl(html);
        
        if (!videoUrl) {
            console.log('Main page failed, trying embed page...');
            // Try embed page as fallback
            const embedUrl = url.replace(/\/?$/, '/embed/captioned/');
            const embedResponse = await axios({
                method: 'GET',
                url: embedUrl,
                headers: headers,
                timeout: 20000,
                validateStatus: function (status) {
                    return status >= 200 && status < 500;
                }
            });
            
            const embedVideoUrl = extractVideoUrl(embedResponse.data);
            if (embedVideoUrl) {
                const thumbnail = extractThumbnail(embedResponse.data);
                console.log('Found video URL via embed page');
                return res.json({ 
                    success: true, 
                    downloadUrl: embedVideoUrl,
                    thumbnail: thumbnail,
                    mediaType: 'video',
                    category: 'reel',
                    via: 'embed'
                });
            }
            
            console.log('Both main and embed pages failed');
            return res.status(404).json({ 
                success: false, 
                message: 'Could not find downloadable video. The content may be private or not accessible.' 
            });
        }

        const thumbnail = extractThumbnail(html);
        console.log('Found video URL:', videoUrl.substring(0, 50) + '...');

        res.json({ 
            success: true, 
            downloadUrl: videoUrl,
            thumbnail: thumbnail,
            mediaType: 'video',
            category: 'reel',
            via: 'main-page'
        });

    } catch (error) {
        console.error('Download error:', error.message);
        res.status(500).json({ 
            success: false, 
            message: 'Failed to fetch Instagram page. Please try again.' 
        });
    }
});

// Download endpoint - buffers entire video then sends as complete file
app.get('/api/download-file', async (req, res) => {
    const { url } = req.query;

    if (!url) {
        return res.status(400).send('URL is required');
    }

    try {
        console.log('Starting download for:', url.substring(0, 50) + '...');
        
        const response = await axios({
            method: 'GET',
            url: url,
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                'Referer': 'https://www.instagram.com/',
                'Accept': '*/*',
                'Accept-Language': 'en-US,en;q=0.9'
            },
            responseType: 'arraybuffer',
            timeout: 120000,
            validateStatus: function (status) {
                return status >= 200 && status < 500;
            }
        });

        if (!response.data || response.data.byteLength === 0) {
            throw new Error('No data received from Instagram');
        }

        console.log('Downloaded:', response.data.byteLength, 'bytes');

        // Set download headers
        const contentType = response.headers['content-type'] || 'video/mp4';
        
        res.setHeader('Content-Type', contentType);
        res.setHeader('Content-Disposition', 'attachment; filename="instagram-reel.mp4"');
        res.setHeader('Content-Length', response.data.byteLength);
        res.setHeader('Content-Transfer-Encoding', 'binary');
        res.setHeader('Cache-Control', 'no-cache');

        // Send the complete buffer
        res.send(Buffer.from(response.data));

        console.log('File sent successfully');

    } catch (error) {
        console.error('Download error:', error.message);
        if (!res.headersSent) {
            res.status(500).send('Failed to download video: ' + error.message);
        }
    }
});

// Video proxy endpoint to bypass CORS (for playback only)
app.get('/api/proxy-video', async (req, res) => {
    const { url } = req.query;

    if (!url) {
        return res.status(400).send('URL is required');
    }

    try {
        const response = await axios({
            method: 'GET',
            url: url,
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                'Referer': 'https://www.instagram.com/',
                'Accept': '*/*',
                'Accept-Language': 'en-US,en;q=0.9',
                'Range': req.headers.range || ''
            },
            responseType: 'stream',
            timeout: 30000,
            validateStatus: function (status) {
                return status >= 200 && status < 500;
            }
        });

        // Set appropriate headers for video playback
        const contentType = response.headers['content-type'] || 'video/mp4';
        res.setHeader('Content-Type', contentType);
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
        res.setHeader('Accept-Ranges', 'bytes');
        
        if (response.headers['content-range']) {
            res.setHeader('Content-Range', response.headers['content-range']);
            res.status(206); // Partial Content
        }
        
        if (response.headers['content-length']) {
            res.setHeader('Content-Length', response.headers['content-length']);
        }

        // Handle OPTIONS request for CORS preflight
        if (req.method === 'OPTIONS') {
            res.status(200).end();
            return;
        }

        // Pipe the video stream to response
        response.data.pipe(res);

        response.data.on('error', (err) => {
            console.error('Stream error:', err);
            if (!res.headersSent) {
                res.status(500).send('Stream error');
            }
        });

    } catch (error) {
        console.error('Video proxy error:', error.message);
        if (!res.headersSent) {
            res.status(500).send('Failed to proxy video');
        }
    }
});

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
});
